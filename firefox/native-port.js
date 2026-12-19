// Separate channel for the 0.12 host. Previous installations stay untouched.
const desktopConnection = {reason:'starting',hostVersion:null,installType:null,firefoxPid:null,channel:null};
class FirefoxNativePort {
  constructor() {
    this.readyState = 0;
    this.port = browser.runtime.connectNative('io.github.bcosn.firefox_control_v3');
    this.port.onMessage.addListener(async message => {
      if (this.readyState === 3) return;
      if (message.type === 'unavailable') {
        desktopConnection.reason = message.reason;
      } else if (message.type === 'ready') {
        desktopConnection.hostVersion = message.version;
        desktopConnection.firefoxPid = Number.isSafeInteger(message.firefoxPid) ? message.firefoxPid : null;
        desktopConnection.channel = message.channel;
        const self = await browser.management.getSelf().catch(() => null);
        desktopConnection.installType = self?.installType || 'unknown';
        await pausedLoaded;
        if (this.readyState !== 0) return;
        this.port.postMessage({
          type:'extensionVersion', version:browser.runtime.getManifest().version,
          installType:desktopConnection.installType, paused
        });
      } else if (message.type === 'connected' && this.readyState === 0) {
        this.readyState = 1;
        desktopConnection.reason = null;
        this.onopen?.();
      } else if (this.readyState === 1) {
        this.onmessage?.({data:JSON.stringify(message)});
      }
    });
    this.port.onDisconnect.addListener(() => {
      if (this.readyState === 3) return;
      if (desktopConnection.reason !== 'profile_busy') desktopConnection.reason = 'host_unavailable';
      desktopConnection.hostVersion = null;
      desktopConnection.firefoxPid = null;
      desktopConnection.channel = null;
      this.readyState = 3;
      this.onclose?.({code:0});
    });
  }
  send(data) {
    const message = JSON.parse(data);
    if (this.readyState !== 1) return;
    if (Number.isSafeInteger(message.id) || message.type === 'paused') this.port.postMessage(message);
  }
  close() {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.port.disconnect();
  }
}
