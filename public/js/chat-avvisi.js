// Chat · schermo acceso mentre risponde (wake lock), campanella e notifica di fine (segnaposto del plugin)
// --- Wake Lock — keep screen alive during active streaming ---
var _wakeLock = null;
window.requestWakeLock = async function requestWakeLock() {
  if (!('wakeLock' in navigator)) return;
  try {
    _wakeLock = await navigator.wakeLock.request('screen');
    _wakeLock.addEventListener('release', function() { _wakeLock = null; });
  } catch(e) {}
};
window.releaseWakeLock = function releaseWakeLock() {
  if (_wakeLock) { _wakeLock.release(); _wakeLock = null; }
};

// --- Done Notification: chime + push ---
// Actual implementations live in chime-notifications plugin.
// These are thin dispatchers so bare-name calls work inside the IIFE.
// Plugin overrides window.* versions when it loads.
window.playDoneChime = window.playDoneChime || function() {};
window.notifyDone = window.notifyDone || function() {};
window.requestNotificationPermission = window.requestNotificationPermission || function() {};
