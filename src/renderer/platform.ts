// Electron supplies the platform for window controls, shortcuts and native labels.
export const platform = new URLSearchParams(location.search).get('platform') ?? 'web';
