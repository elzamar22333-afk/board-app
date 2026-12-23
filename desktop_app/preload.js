const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('plbWindowControls', {
  minimize: () => ipcRenderer.send('plb-window-minimize'),
  toggleFullscreen: () => ipcRenderer.invoke('plb-window-toggle-fullscreen')
});
window.addEventListener('DOMContentLoaded', () => {
  const makeButton = (title, text, right, onClick) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.title = title;
    button.setAttribute('aria-label', title);
    button.textContent = text;
    Object.assign(button.style, {
      position: 'fixed', top: '8px', right, zIndex: '2147483647',
      width: '38px', height: '30px', border: '1px solid #94a3b8',
      borderRadius: '7px', background: '#ffffff', color: '#0f172a',
      font: 'bold 18px Arial', lineHeight: '20px', cursor: 'pointer',
      boxShadow: '0 2px 8px #0003'
    });
    button.addEventListener('click', (event) => {
      event.preventDefault();
      event.stopPropagation();
      onClick();
    });
    document.body.appendChild(button);
    return button;
  };
  makeButton('إلغاء / تفعيل ملء الشاشة', '⛶', '10px', () => {
    window.plbWindowControls.toggleFullscreen();
  });
  makeButton('تصغير النافذة', '—', '54px', () => {
    window.plbWindowControls.minimize();
  });
});
