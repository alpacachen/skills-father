const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { readJson, writeJson, jsonHeaders, clientPattern } = require('./integrations.cjs');
const { maxBackupBytes } = require('./snapshot.cjs');

const repository = 'skills-father-backup';
const backupFile = 'skills-father.snapshot.json.gz';
const everyDay = 24 * 60 * 60 * 1000;
const raw = 'application/vnd.github.raw+json';

function fingerprint(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function createGitHubBackup({ directory, library, safeStorage, installedAgents, onRestore = () => {}, request = fetch }) {
  const stateFile = path.join(directory, 'github-backup.json');
  let flow = null;
  let work = null;
  let notice = null;

  function statusMessage(error) {
    return error instanceof Error ? error.message : 'GitHub 备份操作失败。';
  }

  async function api(endpoint, token, options = {}) {
    const { method = 'GET', body, accept = jsonHeaders.Accept, nullable = false } = options;
    const response = await request(`https://api.github.com${endpoint}`, {
      method, redirect: 'error', signal: AbortSignal.timeout(90000),
      headers: { ...jsonHeaders, Accept: accept, Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    if (nullable && response.status === 404) return null;
    if (response.status === 401) throw new Error('GitHub 登录已失效，请重新绑定。');
    if (!response.ok) throw new Error(`GitHub 请求失败（HTTP ${response.status}）。`);
    return response;
  }

  async function oauth(endpoint, fields) {
    const response = await request(`https://github.com/login/${endpoint}`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields),
    });
    if (!response.ok) throw new Error(`无法完成 GitHub 授权（HTTP ${response.status}）。`);
    const result = await response.json();
    return result;
  }

  function endpoint(login, suffix = '') {
    return `/repos/${encodeURIComponent(login)}/${repository}${suffix}`;
  }

  async function getBackup(login, token) {
    const repo = await api(endpoint(login), token);
    if (!(await repo.json()).private) throw new Error(`配置的 GitHub 仓库 ${repository} 需要是私有仓库。`);
    const response = await api(endpoint(login, `/contents/${backupFile}`), token,
      { accept: 'application/vnd.github.object+json', nullable: true });
    if (!response) return null;
    const file = await response.json();
    if (file.type !== 'file' || !/^[a-f0-9]{40,64}$/.test(file.sha) || !Number.isSafeInteger(file.size) || file.size <= 0 || file.size > maxBackupBytes) {
      throw new Error('GitHub 上的快照文件不受支持。');
    }
    return file;
  }

  async function readBackup(login, token, file) {
    if (file.encoding === 'base64' && file.content) {
      const bytes = Buffer.from(file.content, 'base64');
      if (bytes.length !== file.size) throw new Error('GitHub 快照的大小不一致。');
      return bytes;
    }
    const response = await api(endpoint(login, `/git/blobs/${file.sha}`), token, { accept: raw });
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBackupBytes || size > file.size) throw new Error('GitHub 快照的大小不一致。');
      chunks.push(chunk);
    }
    if (size !== file.size) throw new Error('GitHub 快照未完整下载。');
    return Buffer.concat(chunks, size);
  }

  async function restore(connection, token, remote) {
    const bytes = await readBackup(connection.login, token, remote);
    const result = await library.restore(bytes, await installedAgents());
    onRestore();
    await writeJson(stateFile, { ...connection, remoteSha: remote.sha, hash: fingerprint(bytes), lastBackup: remote.sha === connection.remoteSha ? connection.lastBackup : null,
      lastSync: new Date().toISOString(), pendingAgents: result.skipped });
    notice = { kind: 'success', text: `恢复了 ${result.count} 个 Skill。${result.skipped.length ? ` ${result.skipped.join('、')} 的预设待应用。` : ''}` };
  }

  async function backup(connection, token, remote) {
    const { skills } = await library.list();
    if (remote && !connection.remoteSha && !skills.length) return restore(connection, token, remote);
    const bytes = await library.snapshot();
    const hash = fingerprint(bytes);
    if ((remote?.sha || null) !== connection.remoteSha) {
      if (remote && fingerprint(await readBackup(connection.login, token, remote)) === hash) {
        await writeJson(stateFile, { ...connection, remoteSha: remote.sha, hash, lastSync: new Date().toISOString() });
        notice = { kind: 'success', text: '本机技能库与已有备份一致。' };
        return;
      }
      throw new Error('远端备份已变更。可以在空技能库恢复，当前库和远端文件均已保留。');
    }
    if (remote && hash === connection.hash) {
      await writeJson(stateFile, { ...connection, lastSync: new Date().toISOString() });
      notice = { kind: 'success', text: '技能库已备份到最新状态。' };
      return;
    }
    const response = await api(endpoint(connection.login, `/contents/${backupFile}`), token, {
      method: 'PUT', body: { message: 'Back up Skills Father library', content: bytes.toString('base64'), ...(remote ? { sha: remote.sha } : {}) },
    });
    const updated = await response.json();
    if (!/^[a-f0-9]{40,64}$/.test(updated.content?.sha || '')) throw new Error('GitHub 未返回新的备份版本。');
    const date = new Date().toISOString();
    await writeJson(stateFile, { ...connection, remoteSha: updated.content.sha, hash, lastBackup: date, lastSync: date });
    notice = { kind: 'success', text: `已备份 ${skills.length} 个 Skill。` };
  }

  async function connect(token) {
    const encrypted = safeStorage.encryptString(token).toString('base64');
    const user = await (await api('/user', token)).json();
    const login = user?.login;
    if (typeof login !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9-]{0,38}$/.test(login)) throw new Error('无法识别 GitHub 账号。');
    const existing = await api(endpoint(login), token, { nullable: true });
    if (existing) {
      if (!(await existing.json()).private) throw new Error(`同名仓库 ${repository} 已存在且公开，请将它设为私有后重试。`);
    } else {
      const created = await api('/user/repos', token, {
        method: 'POST', body: { name: repository, private: true, auto_init: true, description: 'Private Skills Father library backup' },
      });
      if (!(await created.json()).private) throw new Error('GitHub 未确认已创建私有仓库。');
    }
    const connection = { login, encrypted, remoteSha: null,
      hash: null, lastBackup: null, lastSync: null, pendingAgents: [] };
    await writeJson(stateFile, connection);
    const remote = await getBackup(login, token);
    await backup(connection, token, remote);
  }

  function poll(session, wait) {
    session.timer = setTimeout(async () => {
      if (flow !== session) return;
      if (session.expires <= Date.now()) {
        flow = null;
        notice = { kind: 'error', text: '设备验证码已过期，请重新连接。' };
        return;
      }
      try {
        const result = await oauth('oauth/access_token', {
          client_id: session.clientId, device_code: session.deviceCode, grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        });
        if (flow !== session) return;
        if (result.error === 'authorization_pending') return poll(session, session.interval);
        if (result.error === 'slow_down') {
          session.interval += 5000;
          return poll(session, session.interval);
        }
        if (typeof result.access_token !== 'string' || !result.access_token) throw new Error('GitHub 授权未完成，请重新连接。');
        flow = null;
        work = 'connecting';
        await connect(result.access_token);
      } catch (error) {
        if (flow === session || work === 'connecting') {
          flow = null;
          notice = { kind: 'error', text: statusMessage(error) };
        }
      } finally {
        if (work === 'connecting') work = null;
      }
    }, wait);
    session.timer.unref();
  }

  async function synchronize(mode, auto = false) {
    if (work || flow) return;
    work = mode;
    try {
      const connection = await readJson(stateFile);
      if (!connection) return;
      if (auto && connection.lastSync && Date.now() - Date.parse(connection.lastSync) < everyDay) return;
      notice = null;
      let token;
      try { token = safeStorage.decryptString(Buffer.from(connection.encrypted, 'base64')); }
      catch { throw new Error('无法读取本机保存的 GitHub 登录，请重新绑定。'); }
      const remote = await getBackup(connection.login, token);
      if (mode === 'restoring') {
        if (!remote) throw new Error('私有仓库里还没有备份。');
        await restore(connection, token, remote);
      } else await backup(connection, token, remote);
    } catch (error) {
      notice = { kind: 'error', text: statusMessage(error) };
    } finally {
      work = null;
    }
  }

  async function status() {
    const connection = await readJson(stateFile);
    return {
      login: connection?.login || null, repository, lastBackup: connection?.lastBackup || null,
      lastSync: connection?.lastSync || null, pendingAgents: connection?.pendingAgents || [],
      device: flow?.deviceCode ? { code: flow.userCode, expires: flow.expires } : null,
      working: work,
      notice,
    };
  }

  return {
    status,
    async begin(clientId) {
      if (!clientPattern.test(clientId)) throw new Error('请先填写启用了 Device Flow 的 GitHub OAuth Client ID。');
      if (work || flow) return status();
      if (!safeStorage.isEncryptionAvailable() || (process.platform === 'linux' && safeStorage.getSelectedStorageBackend?.() === 'basic_text')) {
        throw new Error('当前系统的凭据存储不可用。');
      }
      work = 'authorizing';
      notice = null;
      try {
        const device = await oauth('device/code', { client_id: clientId, scope: 'repo' });
        if (!device.device_code || !device.user_code || !Number.isFinite(device.expires_in)) throw new Error('无法取得 GitHub 设备验证码。');
        flow = { clientId, deviceCode: device.device_code, userCode: device.user_code,
          expires: Date.now() + device.expires_in * 1000, interval: Math.max(1, Number(device.interval) || 5) * 1000 };
        poll(flow, flow.interval);
      } finally { work = null; }
      return status();
    },
    cancel() { clearTimeout(flow?.timer); flow = null; return status(); },
    async disconnect() {
      if (work) throw new Error('等待当前备份操作结束后再解除绑定。');
      work = 'disconnecting';
      clearTimeout(flow?.timer);
      flow = null;
      try { await fs.rm(stateFile, { force: true }); notice = null; }
      finally { work = null; }
      return status();
    },
    async backup() { await synchronize('backing-up'); return status(); },
    async restore() { await synchronize('restoring'); return status(); },
    tick: () => synchronize('backing-up', true),
  };
}

module.exports = { createGitHubBackup };
