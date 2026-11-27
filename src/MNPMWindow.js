// 插件市场浮动窗口几何约束、拖拽移动、右下角缩放与持久化。
var MNPMWindow = (function () {
  var KEY = 'cn.marginnote.mn-plugin-market.windowFrame';

  function frame(value) {
    if (!value) return null;
    var result = {};
    var names = ['x', 'y', 'width', 'height'];
    for (var i = 0; i < names.length; i++) {
      var k = names[i];
      result[k] = Number(value[k]);
      if (!Number.isFinite(result[k])) return null;
    }
    return result.width > 0 && result.height > 0 ? result : null;
  }

  function parse(value) {
    try { return frame(JSON.parse(String(value || ''))); } catch (_) { return null; }
  }

  function bounds(controller) {
    var study = MNPMNative.study(controller);
    return study && study.view ? frame(study.view.bounds) : null;
  }

  function clamp(val, low, high) {
    return Math.max(low, Math.min(high, val));
  }

  function normalize(value, area, keepPosition) {
    var margin = Math.min(10, area.width / 4, area.height / 4);
    var maxWidth = Math.max(1, area.width - margin * 2);
    var maxHeight = Math.max(1, area.height - margin * 2);
    var width = clamp(value.width, Math.min(360, maxWidth), maxWidth);
    var height = clamp(value.height, Math.min(320, maxHeight), maxHeight);
    return {
      x: keepPosition ? value.x : clamp(value.x, area.x + margin, area.x + area.width - width - margin),
      y: keepPosition ? value.y : clamp(value.y, area.y + margin, area.y + area.height - height - margin),
      width: width,
      height: height
    };
  }

  function initial(area) {
    var width = Math.min(940, area.width * 0.82);
    var height = Math.min(720, area.height * 0.84);
    return normalize({
      x: area.x + (area.width - width) / 2,
      y: area.y + (area.height - height) / 2,
      width: width,
      height: height
    }, area, false);
  }

  function apply(controller, value) {
    var current = controller.view.frame;
    if (current.x !== value.x || current.y !== value.y || current.width !== value.width || current.height !== value.height) {
      controller.view.frame = value;
    }
    return value;
  }

  function layout(controller, keepPosition) {
    var area = bounds(controller);
    if (!area) return null;
    var preferred = keepPosition ? frame(controller.view.frame) : parse(controller.mnpmFrameJSON);
    if (!preferred && typeof NSUserDefaults !== 'undefined') {
      preferred = parse(NSUserDefaults.standardUserDefaults().objectForKey(KEY));
    }
    if (!preferred) preferred = initial(area);
    var value = normalize(preferred, area, keepPosition);
    controller.mnpmFrameJSON = JSON.stringify(value);
    return apply(controller, value);
  }

  function save(controller) {
    var value = frame(controller.view.frame);
    if (!value) return;
    controller.mnpmFrameJSON = JSON.stringify(value);
    if (typeof NSUserDefaults !== 'undefined') {
      NSUserDefaults.standardUserDefaults().setObjectForKey(controller.mnpmFrameJSON, KEY);
    }
  }

  function gesture(controller, recognizer, resizing) {
    var state = Number(MNPMNative.value(recognizer, 'state'));
    if (state !== 1 && state !== 2 && state !== 3 && state !== 4) return;
    var area = bounds(controller);
    if (!area) return;
    var translation = recognizer.translationInView(controller.view.superview);
    var dx = Number(translation.x) || 0;
    var dy = Number(translation.y) || 0;
    var value = frame(controller.view.frame);
    if (!value) return;
    if (resizing) {
      value.width += dx;
      value.height += dy;
      value = normalize(value, area, true);
    } else {
      value.x += dx;
      value.y += dy;
    }
    controller.mnpmFrameJSON = JSON.stringify(value);
    apply(controller, value);
    recognizer.setTranslationInView({ x: 0, y: 0 }, controller.view.superview);
    if (state === 3 || state === 4) save(controller);
  }

  return { layout: layout, save: save, gesture: gesture };
})();
