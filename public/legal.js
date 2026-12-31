(function(){
    function inject(){
        var menu = document.getElementById('dropdownMenu');
        if(menu && !menu.querySelector('[data-legal]')){
            [['terms.html',' Terms of Service'],['privacy.html',' Privacy Policy'],['sitemap.html',' Sitemap']].forEach(function(it){
                var li=document.createElement('li'); li.setAttribute('data-legal','1');
                var a=document.createElement('a'); a.href=it[0]; a.textContent=it[1];
                li.appendChild(a); menu.appendChild(li);
            });
        }
        if(!document.getElementById('museLegalFooter')){
            var f=document.createElement('div');
            f.id='museLegalFooter';
            f.style.cssText='text-align:center;font-size:0.68rem;color:#aaa;padding:18px 12px 20px;line-height:1.6;';
            f.innerHTML='© 2026-2027 Muse Social Media by Amusement Inc Group. · <a href="terms.html" style="color:#ADD8E6;text-decoration:none;">Terms</a> · <a href="privacy.html" style="color:#ADD8E6;text-decoration:none;">Privacy</a> · <a href="sitemap.html" style="color:#ADD8E6;text-decoration:none;">Sitemap</a>';
            document.body.appendChild(f);
        }
    }
    if(document.readyState==='loading') document.addEventListener('DOMContentLoaded', inject);
    else inject();
})();
