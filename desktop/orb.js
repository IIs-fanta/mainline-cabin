// 单击展开，按住拖动，右键打开菜单
const el = document.getElementById('orb');
let start = null, moved = false;
el.addEventListener('pointerdown', (e) => {
  if (e.button) return;
  start = { x: e.screenX, y: e.screenY };
  moved = false;
  el.setPointerCapture(e.pointerId);
  window.orb.send('drag-start');
});
el.addEventListener('pointermove', (e) => {
  if (!start) return;
  if (!moved && Math.hypot(e.screenX - start.x, e.screenY - start.y) < 5) return;
  moved = true;
  window.orb.send('drag-move');
});
const end = () => { if (start) window.orb.send('drag-end'); start = null; };
el.addEventListener('pointerup', end);
el.addEventListener('pointercancel', end);
el.addEventListener('click', () => { if (!moved) window.orb.send('expand'); moved = false; });
el.addEventListener('contextmenu', (e) => { e.preventDefault(); window.orb.send('menu'); });
