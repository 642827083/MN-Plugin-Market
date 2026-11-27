// MarginNote 插件生命周期入口定义。
function createMNMarketAddon(mainPath) {
  return JSB.defineClass('MNPMMarketAddon : JSExtension', {
    sceneWillConnect: function () {
      self.marketMainPath = mainPath;
      self.hasTriggeredStartupCheck = false;
      MNPMUpdater.scheduleBackgroundChecks(self);
    },
    sceneDidBecomeActive: function () {
      if (self.panelController && self.panelController.visible) {
        MNPMPanel.refresh(self.panelController, true);
      }
    },
    notebookWillOpen: function () {
      self.marketMainPath = mainPath;
      if (!self.hasTriggeredStartupCheck) {
        self.hasTriggeredStartupCheck = true;
        MNPMUpdater.scheduleBackgroundChecks(self);
      }
    },
    controllerWillLayoutSubviews: function () {
      if (self.panelController && self.panelController.visible) {
        MNPMWindow.layout(self.panelController, true);
        MNPMPanel.layout(self.panelController);
      }
    },
    notebookWillClose: function () {
      if (self.panelController && self.panelController.visible) {
        MNPMPanel.hide(self.panelController);
      }
    },
    sceneDidDisconnect: function () {
      MNPMUpdater.stopBackgroundChecks();
      if (self.panelController) {
        MNPMPanel.dispose(self.panelController);
        self.panelController = null;
      }
    },
    queryAddonCommandStatus: function () {
      return {
        image: MNPMUpdater.hasBadgeUpdates() ? 'icon-update.png' : 'icon.png',
        object: self,
        selector: 'togglePanel:',
        checked: Boolean(self.panelController && self.panelController.visible)
      };
    },
    togglePanel: function () {
      try {
        self.marketMainPath = mainPath;
        if (!self.panelController || self.panelController.disposed) {
          self.panelController = MNPMPanel.create(self);
        }
        if (self.panelController.visible) MNPMPanel.hide(self.panelController);
        else MNPMPanel.show(self.panelController);
      } catch (error) {
        var msg = String((error && error.message) || error);
        MNPMStorage.log('ERROR', 'togglePanel', msg);
        MNPMNative.hud(self, msg, 3);
      }
    }
  }, {
    addonDidConnect: function () {
      MNPMStorage.clearPendingRestart();
      console.log('[MN Plugin Market] 插件市场已加载');
    },
    addonWillDisconnect: function () {
      MNPMUpdater.stopBackgroundChecks();
    }
  });
}
