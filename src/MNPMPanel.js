// 插件市场独立浮动 UIWebView 面板控制器，兼容 MarginNote 4 / 5。
var MNPMPanel = (function () {
  var N = MNPMNative;

  function fixViewport(view) {
    if (!view) return;
    var scroll = N.value(view, 'scrollView');
    if (!scroll) return;
    scroll.bouncesZoom = false;
    scroll.minimumZoomScale = 1;
    scroll.maximumZoomScale = 1;
    if (N.value(scroll, 'zoomScale') !== 1) scroll.zoomScale = 1;
    var pinch = N.value(scroll, 'pinchGestureRecognizer');
    if (pinch) pinch.enabled = false;
  }

  function control(controller, title, action) {
    var btn = new UIButton({ x: 0, y: 0, width: 44, height: 44 });
    btn.setTitleForState(title, 0);
    btn.setTitleColorForState(UIColor.darkGrayColor(), 0);
    btn.backgroundColor = UIColor.clearColor();
    btn.addTargetActionForControlEvents(controller, action, 1 << 6);
    return btn;
  }

  function layout(controller) {
    if (!controller.panelReady) return;
    var width = controller.view.bounds.width;
    var height = controller.view.bounds.height;
    var headerHeight = 44;
    controller.header.frame = { x: 0, y: 0, width: width, height: headerHeight };
    controller.titleLabel.frame = { x: 44, y: 0, width: Math.max(1, width - 88), height: headerHeight };
    if (controller.closeButton) controller.closeButton.frame = { x: width - 44, y: 0, width: 44, height: 44 };
    controller.webView.frame = { x: 0, y: headerHeight, width: width, height: Math.max(1, height - headerHeight) };
    fixViewport(controller.webView);
    controller.resizeHandle.frame = { x: width - 30, y: height - 30, width: 30, height: 30 };
    controller.retryButton.frame = { x: 20, y: Math.max(50, (height - 44) / 2), width: Math.max(1, width - 40), height: 44 };
  }

  function cancelTimer(controller, key) {
    if (controller[key]) {
      controller[key].invalidate();
      controller[key] = null;
    }
  }

  function cancelChecks(controller) {
    controller.panelCheckId = (controller.panelCheckId || 0) + 1;
    controller.panelChecking = false;
    controller.panelLoading = false;
    cancelTimer(controller, 'panelProbeTimer');
    cancelTimer(controller, 'panelLoadTimer');
  }

  function createWebView(controller) {
    var old = controller.webView;
    var view = new UIWebView(old ? old.frame : { x: 0, y: 44, width: 760, height: 600 });
    view.delegate = controller;
    view.scalesPageToFit = false;
    view.dataDetectorTypes = 0;
    view.backgroundColor = UIColor.whiteColor();
    controller.webView = view;
    fixViewport(view);
    if (old) {
      old.delegate = null;
      old.stopLoading();
      if (old.superview === controller.view) controller.view.insertSubviewAboveSubview(view, old);
      else controller.view.addSubview(view);
      old.removeFromSuperview();
    } else {
      controller.view.addSubview(view);
    }
  }

  function failed(controller, message) {
    cancelChecks(controller);
    controller.retryButton.hidden = false;
    controller.retryButton.setTitleForState('插件市场页面暂未显示，点击重试', 0);
    MNPMStorage.log('WARN', 'panel', '面板加载异常: ' + message);
  }

  function recover(controller, message) {
    if (!controller.visible || controller.disposed) return;
    if ((controller.panelRecoveryCount || 0) >= 1) {
      failed(controller, message);
      return;
    }
    controller.panelRecoveryCount = 1;
    load(controller, true);
  }

  function load(controller, rebuild) {
    cancelChecks(controller);
    try {
      var mainPath = String(controller.addon.marketMainPath || '').replace(/\/$/, '');
      var file = mainPath + '/web-dist/market.html';
      var data = N.readData(file);
      var html = N.dataToString(data);
      if (typeof html !== 'string' || html.indexOf('__MNPM_TOKEN_VALUE__') < 0) {
        throw new Error('插件市场页面资源无法读取，请重新安装插件包');
      }
      if (rebuild) createWebView(controller);
      controller.panelToken = N.token();
      controller.retryButton.hidden = true;
      controller.panelLoading = true;
      var view = controller.webView;
      var id = controller.panelCheckId;
      controller.panelLoadTimer = NSTimer.scheduledTimerWithTimeInterval(8, false, function () {
        controller.panelLoadTimer = null;
        if (id !== controller.panelCheckId || view !== controller.webView || !controller.visible || controller.disposed) return;
        controller.panelLoading = false;
        refresh(controller, false);
      });
      controller.webView.loadHTMLStringBaseURL(html.replace('__MNPM_TOKEN_VALUE__', controller.panelToken), null);
    } catch (error) {
      failed(controller, String(error.message || error));
      N.hud(controller, String(error.message || error));
    }
  }

  function setup(controller) {
    if (controller.panelReady || controller.panelBuilding) return;
    controller.panelBuilding = true;
    try {
      controller.view.backgroundColor = UIColor.whiteColor();
      controller.view.autoresizingMask = 0;
      controller.view.layer.cornerRadius = 10;
      controller.view.layer.masksToBounds = true;
      controller.view.layer.borderWidth = 0.5;
      controller.view.layer.borderColor = UIColor.colorWithWhiteAlpha(0.84, 1);

      createWebView(controller);

      controller.header = new UIView({ x: 0, y: 0, width: 760, height: 44 });
      controller.header.backgroundColor = UIColor.colorWithWhiteAlpha(0.985, 1);
      controller.view.addSubview(controller.header);

      controller.titleLabel = new UILabel({ x: 44, y: 0, width: 672, height: 44 });
      controller.titleLabel.text = 'MN Plugin Market';
      controller.titleLabel.textAlignment = 1;
      controller.titleLabel.font = UIFont.boldSystemFontOfSize(15);
      controller.titleLabel.textColor = UIColor.darkGrayColor();
      controller.titleLabel.userInteractionEnabled = false;
      controller.header.addSubview(controller.titleLabel);

      controller.closeButton = control(controller, '', 'closePanel:');
      controller.closeButton.accessibilityLabel = '关闭插件市场';
      var img = new UIImageView({ x: 12, y: 12, width: 20, height: 20 });
      img.userInteractionEnabled = false;
      img.image = UIImage.imageWithContentsOfFile(String(controller.addon.marketMainPath || '').replace(/\/$/, '') + '/web-dist/toolbar/close@3x.png');
      controller.closeButton.addSubview(img);
      controller.header.addSubview(controller.closeButton);

      controller.resizeHandle = new UIView({ x: 730, y: 610, width: 30, height: 30 });
      var arrow = new UILabel({ x: 0, y: 0, width: 30, height: 30 });
      arrow.text = '↘';
      arrow.font = UIFont.systemFontOfSize(20);
      arrow.textAlignment = 1;
      arrow.textColor = UIColor.darkGrayColor();
      arrow.userInteractionEnabled = false;
      controller.resizeHandle.addSubview(arrow);
      controller.view.addSubview(controller.resizeHandle);

      controller.retryButton = control(controller, '插件市场页面暂未显示，点击重试', 'retryPanel:');
      controller.view.addSubview(controller.retryButton);

      if (typeof UIPanGestureRecognizer !== 'undefined') {
        controller.header.addGestureRecognizer(new UIPanGestureRecognizer(controller, 'movePanel:'));
        controller.resizeHandle.addGestureRecognizer(new UIPanGestureRecognizer(controller, 'resizePanel:'));
      }

      controller.panelReady = true;
      load(controller, false);
      layout(controller);
    } finally {
      controller.panelBuilding = false;
    }
  }

  function refresh(controller, refreshState) {
    if (!controller.visible || controller.disposed || controller.panelLoading || controller.panelChecking) return;
    var view = controller.webView;
    var id = controller.panelCheckId;
    var expected = 'mnpm-ready:' + controller.panelToken;
    controller.panelChecking = true;

    function finish(result) {
      if (id !== controller.panelCheckId || view !== controller.webView || !controller.visible || controller.disposed) return;
      controller.panelChecking = false;
      cancelTimer(controller, 'panelProbeTimer');
      if (String(result || '') !== expected) {
        recover(controller, '网页未就绪或失去响应');
        return;
      }
      controller.panelRecoveryCount = 0;
      controller.retryButton.hidden = true;
      if (refreshState !== false) {
        N.evaluate(view, 'window.__MNPM_REFRESH__&&window.__MNPM_REFRESH__()', 4).catch(function () {});
      }
    }

    controller.panelProbeTimer = NSTimer.scheduledTimerWithTimeInterval(3, false, function () {
      controller.panelProbeTimer = null;
      finish(null);
    });

    try {
      view.evaluateJavaScript(
        '(window.__MNPM_READY__===true&&typeof window.__MNPM_REFRESH__==="function"&&document.getElementById("mnpm-app"))?"mnpm-ready:"+window.__MNPM_TOKEN__:""',
        finish
      );
    } catch (_) {
      finish(null);
    }
  }

  function postEvent(controller, eventName, data) {
    if (!controller || !controller.visible || controller.disposed || !controller.webView) return;
    N.evaluate(controller.webView, 'window.__MNPM_EVENT__&&window.__MNPM_EVENT__(' + N.script({ event: eventName, data: data }) + ')', 3).catch(function () {});
  }

  function show(controller) {
    var study = N.study(controller);
    if (!study || !study.view) throw new Error('请先打开 MarginNote 学习窗口');
    controller.visible = true;
    try {
      setup(controller);
    } catch (error) {
      controller.visible = false;
      cancelChecks(controller);
      throw error;
    }
    study.view.addSubview(controller.view);
    MNPMWindow.layout(controller, false);
    layout(controller);
    refresh(controller, true);
    if (typeof study.refreshAddonCommands === 'function') study.refreshAddonCommands();
  }

  function hide(controller) {
    controller.visible = false;
    cancelChecks(controller);
    MNPMWindow.save(controller);
    if (typeof controller.view.endEditing === 'function') controller.view.endEditing(true);
    controller.view.removeFromSuperview();
    var study = N.study(controller);
    if (study && typeof study.refreshAddonCommands === 'function') study.refreshAddonCommands();
  }

  function dispose(controller) {
    if (!controller) return;
    controller.disposed = true;
    controller.visible = false;
    cancelChecks(controller);
    if (controller.webView) {
      controller.webView.delegate = null;
      controller.webView.stopLoading();
    }
    if (controller.view) controller.view.removeFromSuperview();
  }

  function create(addon) {
    var controller = PanelClass.new();
    controller.addon = addon;
    return controller;
  }

  var PanelClass = JSB.defineClass('MNPMPanelController : UIViewController <UIWebViewDelegate>', {
    viewDidLoad: function () { setup(self); },
    viewDidLayoutSubviews: function () {
      if (self.panelReady) {
        MNPMWindow.layout(self, true);
        layout(self);
      }
    },
    closePanel: function () { hide(self); },
    retryPanel: function () { self.panelRecoveryCount = 0; load(self, true); },
    movePanel: function (gesture) { MNPMWindow.gesture(self, gesture, false); layout(self); },
    resizePanel: function (gesture) { MNPMWindow.gesture(self, gesture, true); layout(self); },
    webViewShouldStartLoadWithRequestNavigationType: function (view, request) {
      if (view !== self.webView) return false;
      var address = N.address(request);
      if (/^mnmarket:/i.test(address)) {
        MNPMWebCommands.local(self, address, view);
        return false;
      }
      if (/^https?:\/\//i.test(address)) {
        N.openExternalURL(address);
        return false;
      }
      return address === 'about:blank';
    },
    webViewDidFinishLoad: function (view) {
      if (view !== self.webView || N.value(view, 'loading') === true) return;
      fixViewport(view);
      self.panelLoading = false;
      cancelTimer(self, 'panelLoadTimer');
      refresh(self, false);
    },
    webViewDidFailLoadWithError: function (view, error) {
      if (view === self.webView && Number(N.value(error, 'code')) !== -999) {
        self.panelLoading = false;
        cancelTimer(self, 'panelLoadTimer');
        refresh(self, false);
      }
    }
  });

  return {
    create: create,
    show: show,
    hide: hide,
    dispose: dispose,
    layout: layout,
    refresh: refresh,
    postEvent: postEvent
  };
})();
