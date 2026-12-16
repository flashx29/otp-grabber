// Sizes each .popup frame to the real height of the popup inside it (same-origin iframe).
// data-scale: CSS scale applied; data-center: vertically center in the 800px canvas.
function fit(){
  document.querySelectorAll('.popup[data-scale]').forEach(box=>{
    const f=box.querySelector('iframe'), s=+box.dataset.scale;
    const d=f.contentDocument; if(!d||!d.body) return;
    const h=Math.ceil(d.querySelector('#app')?.getBoundingClientRect().height||0); if(!h) return;
    f.style.height=h+'px'; f.style.transform=`scale(${s})`;
    box.style.width=Math.round(360*s)+'px'; box.style.height=Math.round(h*s)+'px';
    if('center' in box.dataset) box.style.top=Math.round((800-h*s)/2)+'px';
  });
}
setInterval(fit,100);
