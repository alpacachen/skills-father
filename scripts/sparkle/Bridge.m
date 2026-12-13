// The main process alone drives Sparkle. The renderer never supplies a URL,
// signing key, target path, or native callback.
#import <Sparkle/Sparkle.h>
#import <node_api.h>

typedef void (^Choice)(SPUUserUpdateChoice);

@interface UpdateDriver : NSObject <SPUUserDriver, SPUUpdaterDelegate>
@property(nonatomic, strong) SPUUpdater *updater;
@property(nonatomic, copy) void (^cancel)(void);
@property(nonatomic, copy) Choice download;
@property(nonatomic, copy) Choice install;
@property(nonatomic, copy) NSString *phase;
@property(nonatomic, copy) NSString *version;
@property(nonatomic, copy) NSString *issue;
@property(nonatomic) uint64_t total;
@property(nonatomic) uint64_t received;
@end

@implementation UpdateDriver
- (void)fail:(NSError *)error {
    self.cancel = nil;
    self.download = nil;
    self.install = nil;
    self.phase = @"error";
    NSMutableArray *details = [NSMutableArray array];
    for (int i = 0; error && i < 5; i++) {
        [details addObject:[NSString stringWithFormat:@"%@/%ld", error.domain, (long)error.code]];
        error = error.userInfo[NSUnderlyingErrorKey];
    }
    self.issue = [details componentsJoinedByString:@" / "];
}
- (void)showUpdatePermissionRequest:(SPUUpdatePermissionRequest *)request reply:(void (^)(SUUpdatePermissionResponse *))reply {
    reply([[SUUpdatePermissionResponse alloc] initWithAutomaticUpdateChecks:NO sendSystemProfile:NO]);
}
- (void)showUserInitiatedUpdateCheckWithCancellation:(void (^)(void))cancel { self.cancel = cancel; }
- (BOOL)updater:(SPUUpdater *)updater shouldDownloadReleaseNotesForUpdate:(SUAppcastItem *)item { return NO; }
- (void)showUpdateReleaseNotesWithDownloadData:(SPUDownloadData *)data {}
- (void)showUpdateReleaseNotesFailedToDownloadWithError:(NSError *)error {}
- (void)showUpdateFoundWithAppcastItem:(SUAppcastItem *)item state:(SPUUserUpdateState *)state reply:(Choice)reply {
    self.cancel = nil;
    self.version = item.versionString;
    if (!item.fileURL || item.informationOnlyUpdate || ![item.versionString isEqual:item.displayVersionString]) {
        self.phase = @"error";
        self.issue = @"Unsupported Sparkle release";
        reply(SPUUserUpdateChoiceDismiss);
    } else if (state.stage == SPUUserUpdateStageInstalling) {
        self.phase = @"ready";
        self.install = reply;
    } else {
        self.phase = @"available";
        self.download = reply;
    }
}
- (void)showUpdateNotFoundWithError:(NSError *)error acknowledgement:(void (^)(void))done {
    self.cancel = nil;
    self.phase = @"current";
    done();
}
- (void)showUpdaterError:(NSError *)error acknowledgement:(void (^)(void))done {
    [self fail:error];
    done();
}
- (void)showDownloadInitiatedWithCancellation:(void (^)(void))cancel {
    self.cancel = cancel;
    self.total = 0;
    self.received = 0;
}
- (void)showDownloadDidReceiveExpectedContentLength:(uint64_t)length { self.total = length; }
- (void)showDownloadDidReceiveDataOfLength:(uint64_t)length { self.received += length; }
- (void)showDownloadDidStartExtractingUpdate {
    self.cancel = nil;
    self.phase = @"extracting";
}
- (void)showExtractionReceivedProgress:(double)progress {}
- (void)showReadyToInstallAndRelaunch:(Choice)reply {
    self.cancel = nil;
    self.install = reply;
    self.phase = @"ready";
}
- (void)showInstallingUpdateWithApplicationTerminated:(BOOL)terminated retryTerminatingApplication:(void (^)(void))retry {}
- (void)showUpdateInstalledAndRelaunched:(BOOL)relaunched acknowledgement:(void (^)(void))done { done(); }
- (void)dismissUpdateInstallation {}
@end

static UpdateDriver *driver;
static napi_value command(napi_env env, napi_callback_info info) {
    size_t argc = 1;
    napi_value arg;
    char action[16];
    size_t length;
    if (![NSThread isMainThread] || napi_get_cb_info(env, info, &argc, &arg, NULL, NULL) != napi_ok || argc != 1 ||
        napi_get_value_string_utf8(env, arg, action, sizeof action, &length) != napi_ok) {
        napi_throw_error(env, NULL, "Sparkle requires a main-thread command.");
        return NULL;
    }
    if (!driver) {
        driver = [UpdateDriver new];
        NSBundle *bundle = NSBundle.mainBundle;
        driver.updater = [[SPUUpdater alloc] initWithHostBundle:bundle applicationBundle:bundle userDriver:driver delegate:driver];
        NSError *error = nil;
        if (![driver.updater startUpdater:&error]) {
            driver = nil;
            napi_throw_error(env, NULL, error.localizedDescription.UTF8String);
            return NULL;
        }
    }
    if (strcmp(action, "check") == 0 && !driver.install) {
        // Release the last offer before a scheduled or manual recheck.
        // Sparkle may take another run loop turn to close the old session.
        Choice previous = driver.download;
        driver.download = nil;
        if (previous) previous(SPUUserUpdateChoiceDismiss);
        driver.phase = @"waiting";
        driver.issue = nil;
        driver.version = nil;
    } else if (strcmp(action, "cancel") == 0) {
        void (^cancel)(void) = driver.cancel;
        driver.cancel = nil;
        if (cancel) cancel();
        if (!driver.install) driver.phase = @"error";
    } else if (strcmp(action, "download") == 0 && driver.download) {
        Choice reply = driver.download;
        driver.download = nil;
        driver.phase = @"downloading";
        reply(SPUUserUpdateChoiceInstall);
    } else if (strcmp(action, "install") == 0 && driver.install) {
        Choice reply = driver.install;
        driver.install = nil;
        driver.phase = @"installing";
        reply(SPUUserUpdateChoiceInstall);
    } else if (strcmp(action, "status") != 0 && strcmp(action, "check") != 0) {
        napi_throw_error(env, NULL, "Invalid Sparkle transition.");
        return NULL;
    }
    if ([driver.phase isEqual:@"waiting"] && driver.updater.canCheckForUpdates) {
        driver.phase = @"checking";
        [driver.updater checkForUpdates];
    }
    napi_value state, phase, version, percent, issue;
    napi_create_object(env, &state);
    napi_create_string_utf8(env, (driver.phase ?: @"idle").UTF8String, NAPI_AUTO_LENGTH, &phase);
    napi_create_string_utf8(env, (driver.version ?: @"").UTF8String, NAPI_AUTO_LENGTH, &version);
    napi_create_string_utf8(env, (driver.issue ?: @"").UTF8String, NAPI_AUTO_LENGTH, &issue);
    napi_create_double(env, driver.total ? 100.0 * driver.received / driver.total : 0, &percent);
    napi_set_named_property(env, state, "phase", phase);
    napi_set_named_property(env, state, "version", version);
    napi_set_named_property(env, state, "percent", percent);
    napi_set_named_property(env, state, "issue", issue);
    return state;
}

NAPI_MODULE_INIT() {
    napi_value run;
    napi_create_function(env, "command", NAPI_AUTO_LENGTH, command, NULL, &run);
    return run;
}
