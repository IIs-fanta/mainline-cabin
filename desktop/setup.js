const $ = (id) => document.getElementById(id);
const nice = (k) => k.replaceAll('Control', 'Ctrl').replaceAll('+', ' + ').replace('Space', '空格');
window.setup.get().then((c) => {
  $('server').value = c.server;
  $('autostart').checked = c.autostart;
  $('pinned').checked = c.pinned;
  for (const k of c.hotkeys) $('hotkey').add(new Option(nice(k), k, false, k === c.hotkey));
  if (!c.hotkeyOk) $('msg').textContent = '当前快捷键已被其他程序占用，请换一个';
});
$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('ok').disabled = true;
  $('msg').textContent = '';
  const r = await window.setup.save({ server: $('server').value, hotkey: $('hotkey').value, autostart: $('autostart').checked, pinned: $('pinned').checked });
  if (r?.error) $('msg').textContent = r.error;
  $('ok').disabled = false;
});
