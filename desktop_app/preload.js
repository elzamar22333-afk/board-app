const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('plbWindowControls', {
  minimize: () => ipcRenderer.send('plb-window-minimize')
});
window.addEventListener('DOMContentLoaded', () => {
  const button = document.createElement('button');
  button.type = 'button';
  button.title = 'تصغير النافذة';
  button.setAttribute('aria-label', 'تصغير النافذة');
  button.textContent = '—';
  Object.assign(button.style, {
    position: 'fixed', top: '8px', right: '10px', zIndex: '2147483647',
    width: '38px', height: '30px', border: '1px solid #94a3b8',
    borderRadius: '7px', background: '#ffffff', color: '#0f172a',
    font: 'bold 22px Arial', lineHeight: '20px', cursor: 'pointer',
    boxShadow: '0 2px 8px #0003'
  });
  button.addEventListener('click', (event) => {
    event.preventDefault();
    event.stopPropagation();
    window.plbWindowControls.minimize();
  });
  document.body.appendChild(button);
});
