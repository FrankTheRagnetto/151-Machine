/**
 * Tool Use Visualization Plugin — Client
 *
 * [22/12/2026 #k44g] The activity log itself (steps, elapsed time, summary) lives in ONE
 * place, public/js/chat.js. This plugin kept a second copy of it: every tool was counted
 * twice, a «✓ 0s» line showed under replies without tools, and after a chat switch the steps
 * were written into the previous chat. What stays here is the plugin's identity and its
 * settings (manifest.json: detailLevel, maxVisibleEntries), read by chat.js
 * (impostazionePassi) through The151Machine.getSetting.
 */
(function() {
  if (window.The151Machine && window.The151Machine.register) {
    window.The151Machine.register('tool-use-viz', {
      friendlyToolName: window.friendlyToolName,
      extractToolDetail: window.extractToolDetail,
      addActivity: window.addActivity,
      hideActivity: window.hideActivity,
      showThinkingState: window.showThinkingState,
      appendToolSummary: window.appendToolSummary,
    });
  }
})();
