import { beforeEach } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';

// happy-dom has no layout: give every element a size so `visible()` treats it as on screen,
// unless the test hides it with display:none.
HTMLElement.prototype.getBoundingClientRect = function () {
  return { x: 0, y: 0, top: 0, left: 0, right: 120, bottom: 32, width: 120, height: 32, toJSON() {} } as DOMRect;
};

beforeEach(() => {
  fakeBrowser.reset();
  document.title = '';
  document.body.innerHTML = '';
});
