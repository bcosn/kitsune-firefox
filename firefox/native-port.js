// Firefox starts this host for this extension. There is no WebSocket fallback.
class FirefoxNativePort {
  constructor() {
    this.readyState = 0;
    this.port = browser.runtime.connectNative('io.github.bcosn.firefox_control');
    this.port.onMessage.addListener(message => {
      if (this.readyState === 3) return;
      if (message.type === 'ready') {
        if (this.readyState === 0) {
          this.port.postMessage({type:'extensionVersion', version:browser.runtime.getManifest().version});
          this.readyState = 1;
          this.onopen?.();
        }
      } else if (this.readyState === 1) {
        this.onmessage?.({data:JSON.stringify(message)});
      }
    });
    this.port.onDisconnect.addListener(() => {
      if (this.readyState === 3) return;
      this.readyState = 3;
      this.onclose?.({code:0});
    });
  }
  send(data) {
    const message = JSON.parse(data);
    // Ignore upstream discovery and telemetry. Only answer specific requests.
    if (Number.isSafeInteger(message.id) && this.readyState === 1) this.port.postMessage(message);
  }
  close() {
    if (this.readyState !== 3) {
      this.readyState = 3;
      this.port.disconnect();
    }
  }
}
