import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanConfig, DEFAULT_CONFIG, outputUrl, controlUrl } from '../app/config.js';

test('missing or broken settings fall back to the defaults', () => {
  assert.deepEqual(cleanConfig(null), DEFAULT_CONFIG);
  assert.deepEqual(cleanConfig({ oscPort: 'x', httpPort: 99999, angle: 'magic', output: { size: '1x1', res: '9000' } }), DEFAULT_CONFIG);
});

test('good settings are kept', () => {
  const c = cleanConfig({ oscPort: 9001, httpPort: '8081', autostart: false, angle: 'gl',
    output: { display: 42, size: '1920x1080', fullscreen: true, res: '360', autoOpen: true } });
  assert.equal(c.oscPort, 9001);
  assert.equal(c.httpPort, 8081);
  assert.equal(c.autostart, false);
  assert.equal(c.angle, 'gl');
  assert.deepEqual(c.output, { display: 42, size: '1920x1080', fullscreen: true, onTop: false, res: '360', autoOpen: true, auto: false, fps: '', geo: '' });
});

test('window URLs', () => {
  const c = cleanConfig({ httpPort: 8081, output: { res: '540' } });
  assert.equal(controlUrl(c), 'http://localhost:8081/?ui=dock&res=540&fps=30&aside=1');             // the light preview
  assert.equal(controlUrl(cleanConfig({ preview: 'full' })), 'http://localhost:8080/?ui=dock');
  assert.equal(outputUrl(c), 'http://localhost:8081/?follow=1&panel=0&res=540');
  assert.equal(outputUrl(cleanConfig(null)), 'http://localhost:8080/?follow=1&panel=0');
});

test('holding the frame rate, the frame-rate cap and the geometry detail reach the windows that use them', () => {
  const c = cleanConfig({ preview: 'full', output: { res: '1080', auto: true, fps: '30', geo: '50' } });
  assert.equal(outputUrl(c), 'http://localhost:8080/?follow=1&panel=0&res=1080&auto=1&fps=30&geo=50');
  assert.equal(controlUrl(c), 'http://localhost:8080/?ui=dock&geo=50');      // the preview takes the look, not the limits
  const bad = cleanConfig({ preview: 'huge', output: { fps: '25', geo: '10', auto: 'yes' } });
  assert.equal(bad.preview, 'light');
  assert.deepEqual([bad.output.fps, bad.output.geo, bad.output.auto], ['', '', true]);
});

test('not waiting for the display is off unless it is switched on', () => {
  assert.equal(cleanConfig({}).freePresent, false);
  assert.equal(cleanConfig({ freePresent: 'yes' }).freePresent, false);
  assert.equal(cleanConfig({ freePresent: true }).freePresent, true);
});
