(function(){
  var LANGS = [
    {code:'en',name:'English'},{code:'es',name:'Español'},{code:'fr',name:'Français'},{code:'de',name:'Deutsch'},
    {code:'pt',name:'Português'},{code:'ar',name:'العربية'},{code:'hi',name:'हिन्दी'},{code:'zh',name:'中文'},
    {code:'ja',name:'日本語'},{code:'sw',name:'Kiswahili'},{code:'ru',name:'Русский'},{code:'it',name:'Italiano'},
    {code:'tr',name:'Türkçe'},{code:'id',name:'Bahasa Indonesia'},{code:'ko',name:'한국어'}
  ];
  var en = {
    'Centre':'Centre','Hot':'Hot','Profile':'Profile','Friends':'Friends','Messages':'Messages','Notifications':'Notifications',
    'Slideshow':'Slideshow','Wallet':'Wallet','Groups':'Groups','Events':'Events','Polls':'Polls','Stories':'Stories',
    'Search':'Search','Uploads':'Uploads','Settings':'Settings','Post':'Post','Send':'Send','Cancel':'Cancel',
    'Save Changes':'Save Changes','Delete':'Delete','Sign In':'Sign In','Register':'Register','Enter Muse':'Enter Muse',
    'Create Post':'Create Post','Loading...':'Loading...','My Friends':'My Friends','Requests':'Requests',
    'Find People':'Find People','Add Friend':'Add Friend','Like':'Like','Comment':'Comment','Share':'Share',
    'Bookmark':'Bookmark','Logout':'Logout','Language':'Language','Change Password':'Change Password',
    'Edit Profile':'Edit Profile','Delete Account':'Delete Account','Active Stories':'Active Stories',
    'No stories yet':'No stories yet','Create Poll':'Create Poll','Post Poll':'Post Poll','Create Event':'Create Event',
    'Post Event':'Post Event','Create Group':'Create Group','+ Create Group':'+ Create Group','Mark all read':'Mark all read',
    'Forgot password?':'Forgot password?','Remember me':'Remember me','Welcome Back':'Welcome Back',
    'Create Your Account':'Create Your Account','Tag Name':'Tag Name','Password':'Password','Email Address':'Email Address',
    'Phone Number':'Phone Number','Memorable Word':'Memorable Word','Country':'Country'
  };
  var dict = {
    en: en,
    es: {'Centre':'Centro','Hot':'Popular','Profile':'Perfil','Friends':'Amigos','Messages':'Mensajes','Notifications':'Notificaciones','Slideshow':'Presentación','Wallet':'Cartera','Groups':'Grupos','Events':'Eventos','Polls':'Encuestas','Stories':'Historias','Search':'Buscar','Uploads':'Subidas','Settings':'Ajustes','Post':'Publicar','Send':'Enviar','Cancel':'Cancelar','Save Changes':'Guardar cambios','Delete':'Eliminar','Sign In':'Iniciar sesión','Register':'Registrarse','Enter Muse':'Entrar a Muse','Create Post':'Crear publicación','Loading...':'Cargando...','My Friends':'Mis amigos','Requests':'Solicitudes','Find People':'Buscar personas','Add Friend':'Añadir amigo','Like':'Me gusta','Comment':'Comentar','Share':'Compartir','Bookmark':'Guardar','Logout':'Cerrar sesión','Language':'Idioma','Change Password':'Cambiar contraseña','Edit Profile':'Editar perfil','Delete Account':'Eliminar cuenta','Active Stories':'Historias activas','No stories yet':'Aún no hay historias','Create Poll':'Crear encuesta','Post Poll':'Publicar encuesta','Create Event':'Crear evento','Post Event':'Publicar evento','Create Group':'Crear grupo','+ Create Group':'+ Crear grupo','Mark all read':'Marcar todo leído','Forgot password?':'¿Olvidaste tu contraseña?','Remember me':'Recuérdame','Welcome Back':'Bienvenido de nuevo','Create Your Account':'Crea tu cuenta','Tag Name':'Nombre de etiqueta','Password':'Contraseña','Email Address':'Correo electrónico','Phone Number':'Número de teléfono','Memorable Word':'Palabra memorable','Country':'País'},
    fr: {'Centre':'Centre','Hot':'Tendance','Profile':'Profil','Friends':'Amis','Messages':'Messages','Notifications':'Notifications','Slideshow':'Diaporama','Wallet':'Portefeuille','Groups':'Groupes','Events':'Événements','Polls':'Sondages','Stories':'Stories','Search':'Rechercher','Uploads':'Téléversements','Settings':'Paramètres','Post':'Publier','Send':'Envoyer','Cancel':'Annuler','Save Changes':'Enregistrer','Delete':'Supprimer','Sign In':'Se connecter','Register':'S’inscrire','Enter Muse':'Entrer dans Muse','Create Post':'Créer une publication','Loading...':'Chargement...','My Friends':'Mes amis','Requests':'Demandes','Find People':'Trouver des gens','Add Friend':'Ajouter un ami','Like':'J’aime','Comment':'Commenter','Share':'Partager','Bookmark':'Enregistrer','Logout':'Déconnexion','Language':'Langue','Change Password':'Changer le mot de passe','Edit Profile':'Modifier le profil','Delete Account':'Supprimer le compte','Active Stories':'Stories actives','No stories yet':'Pas encore de stories','Create Poll':'Créer un sondage','Post Poll':'Publier le sondage','Create Event':'Créer un événement','Post Event':'Publier l’événement','Create Group':'Créer un groupe','+ Create Group':'+ Créer un groupe','Mark all read':'Tout marquer comme lu','Forgot password?':'Mot de passe oublié ?','Remember me':'Se souvenir de moi','Welcome Back':'Bon retour','Create Your Account':'Créez votre compte','Tag Name':'Nom de tag','Password':'Mot de passe','Email Address':'Adresse e-mail','Phone Number':'Numéro de téléphone','Memorable Word':'Mot mémorable','Country':'Pays'},
    de: {'Centre':'Zentrum','Hot':'Heiß','Profile':'Profil','Friends':'Freunde','Messages':'Nachrichten','Notifications':'Benachrichtigungen','Slideshow':'Diashow','Wallet':'Geldbörse','Groups':'Gruppen','Events':'Veranstaltungen','Polls':'Umfragen','Stories':'Storys','Search':'Suchen','Uploads':'Uploads','Settings':'Einstellungen','Post':'Posten','Send':'Senden','Cancel':'Abbrechen','Save Changes':'Änderungen speichern','Delete':'Löschen','Sign In':'Anmelden','Register':'Registrieren','Enter Muse':'Muse betreten','Create Post':'Beitrag erstellen','Loading...':'Laden...','My Friends':'Meine Freunde','Requests':'Anfragen','Find People':'Personen finden','Add Friend':'Freund hinzufügen','Like':'Gefällt mir','Comment':'Kommentieren','Share':'Teilen','Bookmark':'Lesezeichen','Logout':'Abmelden','Language':'Sprache','Change Password':'Passwort ändern','Edit Profile':'Profil bearbeiten','Delete Account':'Konto löschen','Active Stories':'Aktive Storys','No stories yet':'Noch keine Storys','Create Poll':'Umfrage erstellen','Post Poll':'Umfrage posten','Create Event':'Event erstellen','Post Event':'Event posten','Create Group':'Gruppe erstellen','+ Create Group':'+ Gruppe erstellen','Mark all read':'Alle als gelesen markieren','Forgot password?':'Passwort vergessen?','Remember me':'Angemeldet bleiben','Welcome Back':'Willkommen zurück','Create Your Account':'Konto erstellen','Tag Name':'Tag-Name','Password':'Passwort','Email Address':'E-Mail-Adresse','Phone Number':'Telefonnummer','Memorable Word':'Merkwort','Country':'Land'},
    pt: {'Centre':'Centro','Hot':'Popular','Profile':'Perfil','Friends':'Amigos','Messages':'Mensagens','Notifications':'Notificações','Slideshow':'Slideshow','Wallet':'Carteira','Groups':'Grupos','Events':'Eventos','Polls':'Enquetes','Stories':'Stories','Search':'Pesquisar','Uploads':'Envios','Settings':'Configurações','Post':'Publicar','Send':'Enviar','Cancel':'Cancelar','Save Changes':'Salvar alterações','Delete':'Excluir','Sign In':'Entrar','Register':'Registrar','Enter Muse':'Entrar no Muse','Create Post':'Criar postagem','Loading...':'Carregando...','My Friends':'Meus amigos','Requests':'Solicitações','Find People':'Encontrar pessoas','Add Friend':'Adicionar amigo','Like':'Curtir','Comment':'Comentar','Share':'Compartilhar','Bookmark':'Salvar','Logout':'Sair','Language':'Idioma','Change Password':'Alterar senha','Edit Profile':'Editar perfil','Delete Account':'Excluir conta','Active Stories':'Stories ativos','No stories yet':'Nenhum story ainda','Create Poll':'Criar enquete','Post Poll':'Publicar enquete','Create Event':'Criar evento','Post Event':'Publicar evento','Create Group':'Criar grupo','+ Create Group':'+ Criar grupo','Mark all read':'Marcar tudo como lido','Forgot password?':'Esqueceu a senha?','Remember me':'Lembrar-me','Welcome Back':'Bem-vindo de volta','Create Your Account':'Crie sua conta','Tag Name':'Nome da tag','Password':'Senha','Email Address':'Endereço de e-mail','Phone Number':'Número de telefone','Memorable Word':'Palavra memorável','Country':'País'},
    ar: {'Centre':'المركز','Hot':'رائج','Profile':'الملف الشخصي','Friends':'الأصدقاء','Messages':'الرسائل','Notifications':'الإشعارات','Slideshow':'عرض الشرائح','Wallet':'المحفظة','Groups':'المجموعات','Events':'الأحداث','Polls':'الاستطلاعات','Stories':'القصص','Search':'بحث','Uploads':'المرفوعات','Settings':'الإعدادات','Post':'نشر','Send':'إرسال','Cancel':'إلغاء','Save Changes':'حفظ التغييرات','Delete':'حذف','Sign In':'تسجيل الدخول','Register':'تسجيل','Enter Muse':'دخول ميوز','Create Post':'إنشاء منشور','Loading...':'جارٍ التحميل...','My Friends':'أصدقائي','Requests':'الطلبات','Find People':'العثور على أشخاص','Add Friend':'إضافة صديق','Like':'إعجاب','Comment':'تعليق','Share':'مشاركة','Bookmark':'حفظ','Logout':'تسجيل الخروج','Language':'اللغة','Change Password':'تغيير كلمة المرور','Edit Profile':'تعديل الملف الشخصي','Delete Account':'حذف الحساب','Active Stories':'القصص النشطة','No stories yet':'لا توجد قصص بعد','Create Poll':'إنشاء استطلاع','Post Poll':'نشر الاستطلاع','Create Event':'إنشاء حدث','Post Event':'نشر الحدث','Create Group':'إنشاء مجموعة','+ Create Group':'+ إنشاء مجموعة','Mark all read':'تحديد الكل كمقروء','Forgot password?':'نسيت كلمة المرور؟','Remember me':'تذكرني','Welcome Back':'مرحباً بعودتك','Create Your Account':'أنشئ حسابك','Tag Name':'اسم الوسم','Password':'كلمة المرور','Email Address':'البريد الإلكتروني','Phone Number':'رقم الهاتف','Memorable Word':'كلمة مميزة','Country':'الدولة'},
    hi: {'Centre':'केंद्र','Hot':'लोकप्रिय','Profile':'प्रोफ़ाइल','Friends':'मित्र','Messages':'संदेश','Notifications':'सूचनाएँ','Slideshow':'स्लाइडशो','Wallet':'वॉलेट','Groups':'समूह','Events':'इवेंट','Polls':'पोल','Stories':'स्टोरी','Search':'खोजें','Uploads':'अपलोड','Settings':'सेटिंग्स','Post':'पोस्ट','Send':'भेजें','Cancel':'रद्द करें','Save Changes':'परिवर्तन सहेजें','Delete':'हटाएं','Sign In':'साइन इन','Register':'रजिस्टर','Enter Muse':'म्यूज़ में प्रवेश करें','Create Post':'पोस्ट बनाएं','Loading...':'लोड हो रहा है...','My Friends':'मेरे मित्र','Requests':'अनुरोध','Find People':'लोग खोजें','Add Friend':'मित्र जोड़ें','Like':'पसंद','Comment':'टिप्पणी','Share':'साझा करें','Bookmark':'बुकमार्क','Logout':'लॉग आउट','Language':'भाषा','Change Password':'पासवर्ड बदलें','Edit Profile':'प्रोफ़ाइल संपादित करें','Delete Account':'खाता हटाएं','Active Stories':'सक्रिय स्टोरी','No stories yet':'अभी कोई स्टोरी नहीं','Create Poll':'पोल बनाएं','Post Poll':'पोल पोस्ट करें','Create Event':'इवेंट बनाएं','Post Event':'इवेंट पोस्ट करें','Create Group':'समूह बनाएं','+ Create Group':'+ समूह बनाएं','Mark all read':'सभी को पढ़ा हुआ करें','Forgot password?':'पासवर्ड भूल गए?','Remember me':'मुझे याद रखें','Welcome Back':'वापसी पर स्वागत है','Create Your Account':'अपना खाता बनाएं','Tag Name':'टैग नाम','Password':'पासवर्ड','Email Address':'ईमेल पता','Phone Number':'फ़ोन नंबर','Memorable Word':'यादगार शब्द','Country':'देश'},
    zh: {'Centre':'中心','Hot':'热门','Profile':'个人资料','Friends':'好友','Messages':'消息','Notifications':'通知','Slideshow':'幻灯片','Wallet':'钱包','Groups':'群组','Events':'活动','Polls':'投票','Stories':'故事','Search':'搜索','Uploads':'上传','Settings':'设置','Post':'发布','Send':'发送','Cancel':'取消','Save Changes':'保存更改','Delete':'删除','Sign In':'登录','Register':'注册','Enter Muse':'进入 Muse','Create Post':'创建帖子','Loading...':'加载中...','My Friends':'我的好友','Requests':'请求','Find People':'找人','Add Friend':'添加好友','Like':'赞','Comment':'评论','Share':'分享','Bookmark':'收藏','Logout':'退出','Language':'语言','Change Password':'修改密码','Edit Profile':'编辑资料','Delete Account':'删除账户','Active Stories':'活跃故事','No stories yet':'暂无故事','Create Poll':'创建投票','Post Poll':'发布投票','Create Event':'创建活动','Post Event':'发布活动','Create Group':'创建群组','+ Create Group':'+ 创建群组','Mark all read':'全部标为已读','Forgot password?':'忘记密码？','Remember me':'记住我','Welcome Back':'欢迎回来','Create Your Account':'创建账户','Tag Name':'标签名','Password':'密码','Email Address':'电子邮箱','Phone Number':'电话号码','Memorable Word':'记忆词','Country':'国家'},
    ja: {'Centre':'センター','Hot':'人気','Profile':'プロフィール','Friends':'友達','Messages':'メッセージ','Notifications':'通知','Slideshow':'スライドショー','Wallet':'ウォレット','Groups':'グループ','Events':'イベント','Polls':'投票','Stories':'ストーリー','Search':'検索','Uploads':'アップロード','Settings':'設定','Post':'投稿','Send':'送信','Cancel':'キャンセル','Save Changes':'変更を保存','Delete':'削除','Sign In':'サインイン','Register':'登録','Enter Muse':'Museに入る','Create Post':'投稿を作成','Loading...':'読み込み中...','My Friends':'友達','Requests':'リクエスト','Find People':'人を探す','Add Friend':'友達追加','Like':'いいね','Comment':'コメント','Share':'共有','Bookmark':'ブックマーク','Logout':'ログアウト','Language':'言語','Change Password':'パスワード変更','Edit Profile':'プロフィール編集','Delete Account':'アカウント削除','Active Stories':'アクティブストーリー','No stories yet':'ストーリーはまだありません','Create Poll':'投票を作成','Post Poll':'投票を投稿','Create Event':'イベント作成','Post Event':'イベント投稿','Create Group':'グループ作成','+ Create Group':'+ グループ作成','Mark all read':'すべて既読','Forgot password?':'パスワードを忘れた？','Remember me':'ログイン状態を保持','Welcome Back':'おかえりなさい','Create Your Account':'アカウント作成','Tag Name':'タグ名','Password':'パスワード','Email Address':'メールアドレス','Phone Number':'電話番号','Memorable Word':'覚えやすい言葉','Country':'国'},
    sw: {'Centre':'Kituo','Hot':'Maarufu','Profile':'Wasifu','Friends':'Marafiki','Messages':'Ujumbe','Notifications':'Arifa','Slideshow':'Slaidi','Wallet':'Pochi','Groups':'Vikundi','Events':'Matukio','Polls':'Kura','Stories':'Hadithi','Search':'Tafuta','Uploads':'Pakia','Settings':'Mipangilio','Post':'Chapisha','Send':'Tuma','Cancel':'Ghairi','Save Changes':'Hifadhi mabadiliko','Delete':'Futa','Sign In':'Ingia','Register':'Jisajili','Enter Muse':'Ingia Muse','Create Post':'Unda chapisho','Loading...':'Inapakia...','My Friends':'Marafiki wangu','Requests':'Maombi','Find People':'Tafuta watu','Add Friend':'Ongeza rafiki','Like':'Penda','Comment':'Maoni','Share':'Shiriki','Bookmark':'Alama','Logout':'Toka','Language':'Lugha','Change Password':'Badilisha nenosiri','Edit Profile':'Hariri wasifu','Delete Account':'Futa akaunti','Active Stories':'Hadithi hai','No stories yet':'Bado hakuna hadithi','Create Poll':'Unda kura','Post Poll':'Chapisha kura','Create Event':'Unda tukio','Post Event':'Chapisha tukio','Create Group':'Unda kikundi','+ Create Group':'+ Unda kikundi','Mark all read':'Weka zote kama zimesomwa','Forgot password?':'Umesahau nenosiri?','Remember me':'Nikumbuke','Welcome Back':'Karibu tena','Create Your Account':'Unda akaunti yako','Tag Name':'Jina la tag','Password':'Nenosiri','Email Address':'Barua pepe','Phone Number':'Namba ya simu','Memorable Word':'Neno la kumbukumbu','Country':'Nchi'},
    ru: {'Centre':'Центр','Hot':'Популярное','Profile':'Профиль','Friends':'Друзья','Messages':'Сообщения','Notifications':'Уведомления','Slideshow':'Слайдшоу','Wallet':'Кошелёк','Groups':'Группы','Events':'События','Polls':'Опросы','Stories':'Истории','Search':'Поиск','Uploads':'Загрузки','Settings':'Настройки','Post':'Опубликовать','Send':'Отправить','Cancel':'Отмена','Save Changes':'Сохранить','Delete':'Удалить','Sign In':'Войти','Register':'Регистрация','Enter Muse':'Войти в Muse','Create Post':'Создать пост','Loading...':'Загрузка...','My Friends':'Мои друзья','Requests':'Запросы','Find People':'Найти людей','Add Friend':'Добавить друга','Like':'Нравится','Comment':'Комментарий','Share':'Поделиться','Bookmark':'Сохранить','Logout':'Выйти','Language':'Язык','Change Password':'Сменить пароль','Edit Profile':'Редактировать профиль','Delete Account':'Удалить аккаунт','Active Stories':'Активные истории','No stories yet':'Историй пока нет','Create Poll':'Создать опрос','Post Poll':'Опубликовать опрос','Create Event':'Создать событие','Post Event':'Опубликовать событие','Create Group':'Создать группу','+ Create Group':'+ Создать группу','Mark all read':'Прочитать все','Forgot password?':'Забыли пароль?','Remember me':'Запомнить меня','Welcome Back':'С возвращением','Create Your Account':'Создайте аккаунт','Tag Name':'Имя тега','Password':'Пароль','Email Address':'Эл. почта','Phone Number':'Номер телефона','Memorable Word':'Запоминающееся слово','Country':'Страна'},
    it: {'Centre':'Centro','Hot':'Di tendenza','Profile':'Profilo','Friends':'Amici','Messages':'Messaggi','Notifications':'Notifiche','Slideshow':'Presentazione','Wallet':'Portafoglio','Groups':'Gruppi','Events':'Eventi','Polls':'Sondaggi','Stories':'Storie','Search':'Cerca','Uploads':'Caricamenti','Settings':'Impostazioni','Post':'Pubblica','Send':'Invia','Cancel':'Annulla','Save Changes':'Salva modifiche','Delete':'Elimina','Sign In':'Accedi','Register':'Registrati','Enter Muse':'Entra in Muse','Create Post':'Crea post','Loading...':'Caricamento...','My Friends':'I miei amici','Requests':'Richieste','Find People':'Trova persone','Add Friend':'Aggiungi amico','Like':'Mi piace','Comment':'Commenta','Share':'Condividi','Bookmark':'Salva','Logout':'Esci','Language':'Lingua','Change Password':'Cambia password','Edit Profile':'Modifica profilo','Delete Account':'Elimina account','Active Stories':'Storie attive','No stories yet':'Ancora nessuna storia','Create Poll':'Crea sondaggio','Post Poll':'Pubblica sondaggio','Create Event':'Crea evento','Post Event':'Pubblica evento','Create Group':'Crea gruppo','+ Create Group':'+ Crea gruppo','Mark all read':'Segna tutto come letto','Forgot password?':'Password dimenticata?','Remember me':'Ricordami','Welcome Back':'Bentornato','Create Your Account':'Crea il tuo account','Tag Name':'Nome tag','Password':'Password','Email Address':'Indirizzo email','Phone Number':'Numero di telefono','Memorable Word':'Parola memorabile','Country':'Paese'},
    tr: {'Centre':'Merkez','Hot':'Popüler','Profile':'Profil','Friends':'Arkadaşlar','Messages':'Mesajlar','Notifications':'Bildirimler','Slideshow':'Slayt Gösterisi','Wallet':'Cüzdan','Groups':'Gruplar','Events':'Etkinlikler','Polls':'Anketler','Stories':'Hikayeler','Search':'Ara','Uploads':'Yüklemeler','Settings':'Ayarlar','Post':'Gönder','Send':'Gönder','Cancel':'İptal','Save Changes':'Değişiklikleri Kaydet','Delete':'Sil','Sign In':'Giriş Yap','Register':'Kayıt Ol','Enter Muse':'Muse’a Gir','Create Post':'Gönderi Oluştur','Loading...':'Yükleniyor...','My Friends':'Arkadaşlarım','Requests':'İstekler','Find People':'Kişi Bul','Add Friend':'Arkadaş Ekle','Like':'Beğen','Comment':'Yorum Yap','Share':'Paylaş','Bookmark':'Kaydet','Logout':'Çıkış Yap','Language':'Dil','Change Password':'Şifre Değiştir','Edit Profile':'Profili Düzenle','Delete Account':'Hesabı Sil','Active Stories':'Aktif Hikayeler','No stories yet':'Henüz hikaye yok','Create Poll':'Anket Oluştur','Post Poll':'Anketi Paylaş','Create Event':'Etkinlik Oluştur','Post Event':'Etkinliği Paylaş','Create Group':'Grup Oluştur','+ Create Group':'+ Grup Oluştur','Mark all read':'Tümünü okundu işaretle','Forgot password?':'Şifreni mi unuttun?','Remember me':'Beni hatırla','Welcome Back':'Tekrar hoş geldin','Create Your Account':'Hesabını oluştur','Tag Name':'Etiket Adı','Password':'Şifre','Email Address':'E-posta Adresi','Phone Number':'Telefon Numarası','Memorable Word':'Akılda kalıcı kelime','Country':'Ülke'},
    id: {'Centre':'Pusat','Hot':'Populer','Profile':'Profil','Friends':'Teman','Messages':'Pesan','Notifications':'Notifikasi','Slideshow':'Slideshow','Wallet':'Dompet','Groups':'Grup','Events':'Acara','Polls':'Jajak Pendapat','Stories':'Cerita','Search':'Cari','Uploads':'Unggahan','Settings':'Pengaturan','Post':'Kirim','Send':'Kirim','Cancel':'Batal','Save Changes':'Simpan Perubahan','Delete':'Hapus','Sign In':'Masuk','Register':'Daftar','Enter Muse':'Masuk Muse','Create Post':'Buat Postingan','Loading...':'Memuat...','My Friends':'Teman Saya','Requests':'Permintaan','Find People':'Cari Orang','Add Friend':'Tambah Teman','Like':'Suka','Comment':'Komentar','Share':'Bagikan','Bookmark':'Simpan','Logout':'Keluar','Language':'Bahasa','Change Password':'Ubah Kata Sandi','Edit Profile':'Edit Profil','Delete Account':'Hapus Akun','Active Stories':'Cerita Aktif','No stories yet':'Belum ada cerita','Create Poll':'Buat Jajak Pendapat','Post Poll':'Kirim Jajak Pendapat','Create Event':'Buat Acara','Post Event':'Kirim Acara','Create Group':'Buat Grup','+ Create Group':'+ Buat Grup','Mark all read':'Tandai semua dibaca','Forgot password?':'Lupa kata sandi?','Remember me':'Ingat saya','Welcome Back':'Selamat datang kembali','Create Your Account':'Buat akun Anda','Tag Name':'Nama Tag','Password':'Kata Sandi','Email Address':'Alamat Email','Phone Number':'Nomor Telepon','Memorable Word':'Kata yang mudah diingat','Country':'Negara'},
    ko: {'Centre':'센터','Hot':'인기','Profile':'프로필','Friends':'친구','Messages':'메시지','Notifications':'알림','Slideshow':'슬라이드쇼','Wallet':'지갑','Groups':'그룹','Events':'이벤트','Polls':'투표','Stories':'스토리','Search':'검색','Uploads':'업로드','Settings':'설정','Post':'게시','Send':'보내기','Cancel':'취소','Save Changes':'변경 저장','Delete':'삭제','Sign In':'로그인','Register':'가입','Enter Muse':'Muse 입장','Create Post':'게시물 작성','Loading...':'로딩 중...','My Friends':'내 친구','Requests':'요청','Find People':'사람 찾기','Add Friend':'친구 추가','Like':'좋아요','Comment':'댓글','Share':'공유','Bookmark':'북마크','Logout':'로그아웃','Language':'언어','Change Password':'비밀번호 변경','Edit Profile':'프로필 수정','Delete Account':'계정 삭제','Active Stories':'활성 스토리','No stories yet':'아직 스토리가 없습니다','Create Poll':'투표 만들기','Post Poll':'투표 게시','Create Event':'이벤트 만들기','Post Event':'이벤트 게시','Create Group':'그룹 만들기','+ Create Group':'+ 그룹 만들기','Mark all read':'모두 읽음으로 표시','Forgot password?':'비밀번호를 잊으셨나요?','Remember me':'로그인 유지','Welcome Back':'다시 오신 것을 환영합니다','Create Your Account':'계정 만들기','Tag Name':'태그 이름','Password':'비밀번호','Email Address':'이메일 주소','Phone Number':'전화번호','Memorable Word':'기억하기 쉬운 단어','Country':'국가'}
  };
  function t(key, lang){ return (dict[lang] && dict[lang][key]) || dict.en[key] || key; }
  function translateTextNode(node, lang){
    if(!node || node.nodeValue === null) return;
    if(node._origText === undefined) node._origText = node.nodeValue;
    var orig = node._origText;
    var trimmed = orig.trim();
    if(!trimmed) return;
    if(dict.en[trimmed] !== undefined){
      var trans = t(trimmed, lang);
      node.nodeValue = trans !== trimmed ? orig.replace(trimmed, trans) : orig;
    }
  }
  function translateElement(el, lang){
    if(!el) return;
    if(el.nodeType === 3){ translateTextNode(el, lang); return; }
    if(el.nodeType !== 1) return;
    var tag = el.tagName;
    if(tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') return;
    if(el.placeholder !== undefined){
      if(el._origPlaceholder === undefined) el._origPlaceholder = el.placeholder;
      var p = el._origPlaceholder.trim();
      if(dict.en[p] !== undefined) el.placeholder = t(p, lang);
    }
    if(el.title){
      if(el._origTitle === undefined) el._origTitle = el.title;
      var ti = el._origTitle.trim();
      if(dict.en[ti] !== undefined) el.title = t(ti, lang);
    }
    if(tag === 'OPTION' && el.textContent && !el.dataset.noTranslate){
      if(el._origText === undefined) el._origText = el.textContent;
      var ot = el._origText.trim();
      if(dict.en[ot] !== undefined) el.textContent = t(ot, lang);
    }
    var child = el.firstChild;
    while(child){ translateElement(child, lang); child = child.nextSibling; }
  }
  var applying = false;
  function applyLanguage(lang){
    if(!dict[lang]) lang = 'en';
    localStorage.setItem('muse_lang', lang);
    document.documentElement.lang = lang;
    document.documentElement.dir = (lang === 'ar') ? 'rtl' : 'ltr';
    applying = true;
    translateElement(document.body, lang);
    applying = false;
  }
  function setupSelector(){
    var existing = document.getElementById('languageSelect') || document.getElementById('museLangSelect');
    var sel;
    if(existing){ sel = existing; }
    else {
      sel = document.createElement('select');
      sel.id = 'museLangSelect';
      sel.style.cssText = 'background:rgba(0,0,0,0.5);color:#fff;border:1px solid #ADD8E6;border-radius:12px;padding:4px 8px;font-size:0.75rem;cursor:pointer;';
      var navRight = document.querySelector('.top-nav .nav-right');
      if(navRight) navRight.appendChild(sel);
      else { sel.style.position='fixed'; sel.style.bottom='10px'; sel.style.right='10px'; sel.style.zIndex='99999'; document.body.appendChild(sel); }
    }
    sel.innerHTML = '';
    LANGS.forEach(function(l){
      var o = document.createElement('option'); o.value = l.code; o.textContent = l.name; sel.appendChild(o);
    });
    sel.value = localStorage.getItem('muse_lang') || 'en';
    sel.addEventListener('change', function(){ applyLanguage(this.value); });
  }
  var observer = null;
  function startObserver(){
    if(observer) return;
    observer = new MutationObserver(function(muts){
      if(applying) return;
      var lang = localStorage.getItem('muse_lang') || 'en';
      applying = true;
      muts.forEach(function(m){ m.addedNodes.forEach(function(n){ translateElement(n, lang); }); });
      applying = false;
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }
  document.addEventListener('DOMContentLoaded', function(){
    setupSelector();
    var lang = localStorage.getItem('muse_lang') || 'en';
    applyLanguage(lang);
    startObserver();
  });
  window.museApplyLanguage = applyLanguage;
})();
/* === Muse session ensure === */
(function(){
    try {
        var raw = localStorage.getItem('muse_user');
        if (!raw) return;
        var user = JSON.parse(raw);
        if (!user || !user.id) return;
        var p = (location.pathname || '').toLowerCase();
        var exempt = p.indexOf('login.html') !== -1 || p.indexOf('register.html') !== -1 || p.indexOf('admin.html') !== -1 || p === '/' || p.indexOf('index.html') !== -1 || p === '';
        fetch('/api/auth/from-local', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ id: user.id })
        }).then(function(r){ return r.json(); }).then(function(res){
            if (res && res.needs_login && !exempt) {
                localStorage.removeItem('muse_user');
                window.location.href = 'login.html';
            }
        }).catch(function(){});
    } catch(e) {}
})();

/* === Global menu binder (fixes dropdown on all pages) === */
(function(){
    function bindMenu(){
        var btn = document.getElementById('museMenuBtn');
        if (btn) {
            var clone = btn.cloneNode(true);
            btn.parentNode.replaceChild(clone, btn);
            clone.addEventListener('click', function(e){
                e.stopPropagation();
                var m = document.getElementById('dropdownMenu');
                if (m) m.classList.toggle('show');
            });
        }
        document.addEventListener('click', function(e){
            var menu = document.getElementById('dropdownMenu');
            if (!menu) return;
            if (e.target.closest && (e.target.closest('#dropdownMenu') || e.target.closest('#museMenuBtn'))) return;
            menu.classList.remove('show');
        });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bindMenu);
    else bindMenu();
})();

/* === Media optimizer === */
(function(){
    if (window.__museMediaOpt) return;
    window.__museMediaOpt = true;
    function hasTransformation(url){ return /\/upload\/[a-z]+_[^/]+\//.test(url); }
    function isAvatarContext(el){
        var rx = /(^|\s)(post-av|user-av|friend-av|conv-av|msg-av|owner-av|member-av|slide-av|podium-av|lb-av|hero-avatar|story-header-av|attendee-av|avatar-circle|nav-profile-av|msg-sender-av)(\s|$)/;
        var n = el; for (var i=0;i<7 && n;i++){ if (n.classList && rx.test(n.className)) return true; if (n.id === 'chatAv' || n.id === 'navAvImg') return true; n = n.parentElement; } return false;
    }
    function isSmallContext(el){
        var rx = /(^|\s)(ch-cover|product-img|event-cover|group-cover|story-card|lb-media-thumb|lb-video-thumb|msg-media|post-card-media|hf-media|cpost-media|product-images)(\s|$)/;
        var n = el; for (var i=0;i<5 && n;i++){ if (n.classList && rx.test(n.className)) return true; n = n.parentElement; } return false;
    }
    function isFullContext(el){
        var n = el; for (var i=0;i<6 && n;i++){ if (n.id === 'storyStage' || n.id === 'mediaModalContent' || n.id === 'lightboxImg') return true; if (n.classList && /(^|\s)(slide-media|slide|post-modal|post-media)(\s|$)/.test(n.className)) return true; n = n.parentElement; } return false;
    }
    function optimizeUrl(url, el){
        if (!url || url.indexOf('res.cloudinary.com') === -1) return url;
        if (!/\/(image|video)\/upload\//.test(url)) return url;
        if (hasTransformation(url)) return url;
        if (/\.(mp3|m4a|ogg|wav)(\?|$)/i.test(url)) return url;
        var isVideo = /\/video\/upload\//.test(url) || (el && el.tagName === 'VIDEO');
        var t = isVideo ? 'q_auto,w_720' : isAvatarContext(el) ? 'c_fill,w_100,h_100,q_auto,f_auto' : isSmallContext(el) ? 'c_limit,w_400,q_auto,f_auto' : isFullContext(el) ? 'c_limit,w_1080,q_auto,f_auto' : 'c_limit,w_900,q_auto,f_auto';
        return url.replace(/\/(image|video)\/upload\//, function(m, kind){ return '/' + kind + '/upload/' + t + '/'; });
    }
    function processEl(el){
        if (!el || !el.tagName) return;
        if (el.tagName === 'IMG') {
            var src = el.getAttribute('src'); if (src) { var next = optimizeUrl(src, el); if (next !== src) el.setAttribute('src', next); if (!isAvatarContext(el)) { if (!el.getAttribute('loading')) el.setAttribute('loading','lazy'); if (!el.getAttribute('decoding')) el.setAttribute('decoding','async'); } }
        } else if (el.tagName === 'VIDEO') {
            var vsrc = el.getAttribute('src'); if (vsrc) { var nv = optimizeUrl(vsrc, el); if (nv !== vsrc) el.setAttribute('src', nv); } if (!el.getAttribute('preload')) el.setAttribute('preload','metadata');
        } else if (el.tagName === 'SOURCE') {
            var ssrc = el.getAttribute('src'); if (ssrc) { var ns = optimizeUrl(ssrc, el.parentElement); if (ns !== ssrc) el.setAttribute('src', ns); }
        }
    }
    function scan(root){ if (!root) return; if (root.querySelectorAll) root.querySelectorAll('img, video, source').forEach(processEl); if (root.tagName) processEl(root); }
    function start(){
        scan(document.body);
        var obs = new MutationObserver(function(muts){ muts.forEach(function(m){ if (m.type === 'childList' && m.addedNodes) m.addedNodes.forEach(function(n){ if (n.nodeType === 1) scan(n); }); if (m.type === 'attributes' && m.target) processEl(m.target); }); });
        obs.observe(document.body, { childList:true, subtree:true, attributes:true, attributeFilter:['src'] });
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();

/* === Legal links injection (skips index/login/register/legal pages) === */
(function(){
    function inject(){
        var path = (location.pathname || '').toLowerCase();
        var skipFooterPages = ['index.html','login.html','register.html','terms.html','privacy.html','sitemap.html','admin.html'];
        var isSkipFooter = skipFooterPages.some(function(p){ return path.indexOf(p) !== -1; }) || path === '/' || path === '';
        var menu = document.getElementById('dropdownMenu');
        if (menu && !menu.querySelector('[data-legal]')) {
            [['terms.html','📜 Terms of Service'],['privacy.html','🔒 Privacy Policy'],['sitemap.html','🗺️ Sitemap']].forEach(function(it){
                var li = document.createElement('li'); li.setAttribute('data-legal','1');
                var a = document.createElement('a'); a.href = it[0]; a.textContent = it[1];
                li.appendChild(a); menu.appendChild(li);
            });
        }
        if (!isSkipFooter && !document.getElementById('museLegalFooter') && document.querySelector('.app-container')) {
            var f = document.createElement('div');
            f.id = 'museLegalFooter';
            f.style.cssText = 'text-align:center;font-size:0.68rem;color:#aaa;padding:18px 12px 20px;line-height:1.6;';
            f.innerHTML = '© 2026 Muse Social Media by Amusement Inc. · <a href="terms.html" style="color:#ADD8E6;text-decoration:none;">Terms</a> · <a href="privacy.html" style="color:#ADD8E6;text-decoration:none;">Privacy</a> · <a href="sitemap.html" style="color:#ADD8E6;text-decoration:none;">Sitemap</a>';
            document.body.appendChild(f);
        }
    }
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', inject); else inject();
})();
