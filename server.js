const express = require('express');
const cors = require('cors');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { MongoClient } = require('mongodb');
const cloudinary = require('cloudinary').v2;
require('dotenv').config();

if (process.env.SENTRY_DSN) {
    try {
        const Sentry = require('@sentry/node');
        Sentry.init({ dsn: process.env.SENTRY_DSN, tracesSampleRate: 0.1 });
        console.log('✅ Sentry enabled');
    } catch (e) { console.warn('Sentry init skipped:', e.message); }
}

const app = express();
const PORT = process.env.PORT || 3000;

process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
process.on('uncaughtException', (err) => console.error('Uncaught exception:', err));

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
});

const RENDER_URL = process.env.RENDER_EXTERNAL_URL || 'https://muse-social.app';
const MODERATION_WEBHOOK_URL = process.env.MODERATION_WEBHOOK_URL || (RENDER_URL + '/api/webhook/moderation');
const UPLOAD_PRESET = process.env.CLOUDINARY_UPLOAD_PRESET || 'moderated_uploads';

function rawCloudinaryUpload(fileBuffer, opts) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(opts, (error, result) => {
            if (error) return reject(error);
            resolve(result);
        });
        stream.end(fileBuffer);
    });
}

async function uploadToCloudinary(fileBuffer, folder, resourceType) {
    const base = {
        folder: folder,
        resource_type: resourceType || 'auto',
        notification_url: MODERATION_WEBHOOK_URL
    };
    try {
        return await rawCloudinaryUpload(fileBuffer, Object.assign({}, base, { upload_preset: UPLOAD_PRESET }));
    } catch (err) {
        const msg = String((err && err.message) || '');
        if (/preset/i.test(msg)) {
            console.warn('⚠️ Upload preset "' + UPLOAD_PRESET + '" rejected (' + msg + '). Retrying WITHOUT preset (uploads will not be moderated until preset exists).');
            return await rawCloudinaryUpload(fileBuffer, base);
        }
        throw err;
    }
}

function uploadAudioToCloudinary(fileBuffer, mimetype) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            { folder: 'muse-social/messages', resource_type: 'video', format: 'mp3' },
            (error, result) => { if (error) return reject(error); resolve(result); }
        );
        stream.end(fileBuffer);
    });
}

const MONGO_URI = process.env.MONGO_URI;
const DB_NAME = 'muse-social';
let db;

async function connectDB() {
    if (!MONGO_URI) { console.error('❌ MONGO_URI env var missing. Set it in Render → Environment.'); return null; }
    try {
        const client = new MongoClient(MONGO_URI, { serverSelectionTimeoutMS: 8000 });
        await client.connect();
        db = client.db(DB_NAME);
        console.log('✅ MongoDB connected!');
        try {
            await db.collection('sessions').createIndex({ expires_at: 1 }, { expireAfterSeconds: 0 });
            await db.collection('sessions').createIndex({ id: 1 });
            await db.collection('users').createIndex({ id: 1 });
            await db.collection('users').createIndex({ tag_name: 1 });
            await db.collection('posts').createIndex({ id: 1 });
            await db.collection('posts').createIndex({ user_id: 1, created_at: -1 });
            await db.collection('comments').createIndex({ post_id: 1 });
            await db.collection('notifications').createIndex({ user_id: 1 });
            await db.collection('messages').createIndex({ sender_id: 1, receiver_id: 1 });
            await db.collection('channel_posts').createIndex({ channel_id: 1 });
            await db.collection('channel_subscriptions').createIndex({ channel_id: 1, user_id: 1 });
            await db.collection('products').createIndex({ shop_id: 1 });
        } catch (idxErr) { console.warn('Index warning:', idxErr.message); }
        return db;
    } catch (err) { console.error('❌ MongoDB error:', err.message); return null; }
}

const uploadDirs = ['public/uploads','public/uploads/images','public/uploads/videos','public/uploads/avatars','public/uploads/stories','public/uploads/messages'];
uploadDirs.forEach(dir => { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); });

app.use(cors());
app.use(express.json({ limit: '50mb' }));
app.use(express.static('public'));

const storage = multer.memoryStorage();
const upload = multer({ storage, limits: { fileSize: 150 * 1024 * 1024 } });

function withUpload(middleware) {
    return function(req, res, next) {
        middleware(req, res, function(err) {
            if (err) return next(err);
            if (req.authUserId && req.body && typeof req.body === 'object') {
                if ('userId' in req.body) req.body.userId = req.authUserId;
                if ('senderId' in req.body) req.body.senderId = req.authUserId;
                if ('fromUserId' in req.body) req.body.fromUserId = req.authUserId;
                if ('creatorId' in req.body) req.body.creatorId = req.authUserId;
            }
            next();
        });
    };
}

function col(name) { return db ? db.collection(name) : null; }
function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function parseOptionsField(v) {
    if (Array.isArray(v)) return v;
    if (!v) return [];
    try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; }
    catch (e) { return String(v).split('\n').map(s => s.trim()).filter(Boolean); }
}
function scorePost(p) { return (p.likes_count || 0) * 2 + (p.comments_count || 0) * 3 + (p.views_count || 0) * 0.5; }
function reg(u) { return !!(u && (u.is_registered === true || (u.password_hash && u.password_hash.length > 0))); }

// ===== NEW FEATURE HELPERS =====
function parseWatermark(v) {
    if (!v) return null;
    try {
        var w = typeof v === 'string' ? JSON.parse(v) : v;
        if (w && typeof w === 'object') {
            return {
                text: String(w.text || ''),
                x: Math.max(0, Math.min(100, Number(w.x) || 50)),
                y: Math.max(0, Math.min(100, Number(w.y) || 50)),
                size: Number(w.size) || 14,
                color: String(w.color || '#FFD700'),
                opacity: Number(w.opacity) || 0.85
            };
        }
    } catch (e) {}
    return null;
}
function parseExpiry(v) {
    if (!v) return null;
    var d = new Date(v);
    if (isNaN(d.getTime())) return null;
    return d.toISOString();
}
async function cleanupExpiredEvents() {
    if (!db) return 0;
    try {
        var now = new Date().toISOString();
        var r = await col('events').deleteMany({ expires_at: { $lte: now } });
        return r.deletedCount || 0;
    } catch (e) { return 0; }
}
async function cleanupExpiredPolls() {
    if (!db) return 0;
    try {
        var now = new Date().toISOString();
        var expired = await col('polls').find({ expires_at: { $lte: now } }).project({ id: 1 }).toArray();
        if (!expired.length) return 0;
        var ids = expired.map(function (p) { return p.id; });
        await col('polls').deleteMany({ id: { $in: ids } });
        await col('poll_votes').deleteMany({ poll_id: { $in: ids } });
        return ids.length;
    } catch (e) { return 0; }
}
// ===== SESSIONS =====
const SESSION_COOKIE = 'muse_sid';
const SESSION_DAYS = 30;
const PUBLIC_AUTH_PATHS = new Set([
    '/api/login', '/api/register', '/api/auto-register', '/api/auth/from-local',
    '/api/logout', '/api/forgot-password', '/api/webhook/moderation', '/api/contact-muse'
]);

function parseCookie(header, name) {
    if (!header) return null;
    var parts = header.split(';');
    for (var i = 0; i < parts.length; i++) {
        var idx = parts[i].indexOf('=');
        if (idx === -1) continue;
        var k = parts[i].slice(0, idx).trim();
        if (k === name) return decodeURIComponent(parts[i].slice(idx + 1).trim());
    }
    return null;
}
// ===== AGE / DOB HELPERS =====
function calcAge(dob) {
    if (!dob) return null;
    var d = new Date(dob);
    if (isNaN(d.getTime())) return null;
    var now = new Date();
    var age = now.getFullYear() - d.getFullYear();
    var m = now.getMonth() - d.getMonth();
    if (m < 0 || (m === 0 && now.getDate() < d.getDate())) age--;
    return age;
}
async function createSession(userId) {
    var token = crypto.randomBytes(32).toString('hex');
    var expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
    await col('sessions').insertOne({ id: token, user_id: userId, created_at: new Date(), expires_at: expiresAt });
    return token;
}
function setSessionCookie(res, token) {
    res.setHeader('Set-Cookie', SESSION_COOKIE + '=' + token + '; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=' + (SESSION_DAYS * 86400));
}
function clearSessionCookie(res) {
    res.setHeader('Set-Cookie', SESSION_COOKIE + '=; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=0');
}

// ===== AUTH MIDDLEWARE =====
app.use(async function(req, res, next) {
    if (!req.path.startsWith('/api/')) return next();
    req.authUser = null;
    req.authUserId = null;
    try {
        if (db) {
            var sid = parseCookie(req.headers.cookie, SESSION_COOKIE);
            if (sid) {
                var sess = await col('sessions').findOne({ id: sid });
                if (sess && new Date(sess.expires_at) > new Date()) {
                    var u = await col('users').findOne({ id: sess.user_id });
                    if (u && !u.blocked) { req.authUser = u; req.authUserId = u.id; }
                }
            }
        }
    } catch (e) {}

    if (req.authUserId) {
        if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) {
            if ('userId' in req.body) req.body.userId = req.authUserId;
            if ('senderId' in req.body) req.body.senderId = req.authUserId;
            if ('fromUserId' in req.body) req.body.fromUserId = req.authUserId;
            if ('creatorId' in req.body) req.body.creatorId = req.authUserId;
        }
        try {
            var q = req.query;
            if (q && (q.userId !== undefined || q.viewerId !== undefined)) {
                if (q.userId !== undefined) q.userId = req.authUserId;
                if (q.viewerId !== undefined) q.viewerId = req.authUserId;
                Object.defineProperty(req, 'query', { value: q, writable: true, configurable: true, enumerable: true });
            }
        } catch (e) {}
    }

       var isMutating = (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE');
    var isAdminSurface = req.path.startsWith('/api/admin/')
        || req.path.startsWith('/api/muse-team/')
        || req.path.startsWith('/api/muse-accounts/')
        || req.path.startsWith('/api/ads');
    if (isMutating && !PUBLIC_AUTH_PATHS.has(req.path) && !isAdminSurface) {
        if (!req.authUserId) return res.json({ success: false, error: 'Please sign in to continue' });
    
    }
    next();
});

// ===== HOT LEADERBOARD =====
var hottestCache = { data: null, timestamp: 0 };
function getWeekKey(date) {
    var d = new Date(date); d.setUTCHours(0,0,0,0);
    d.setUTCDate(d.getUTCDate() + 3 - ((d.getUTCDay() + 6) % 7));
    var week1 = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
    var weekNum = 1 + Math.round(((d - week1) / 86400000 - 3 + ((week1.getUTCDay() + 6) % 7)) / 7);
    return d.getUTCFullYear() + '-W' + String(weekNum).padStart(2, '0');
}
function getWeekStartUTC(date) {
    var d = new Date(date); d.setUTCHours(0,0,0,0);
    var dow = d.getUTCDay(); var diff = dow === 0 ? 6 : dow - 1;
    d.setUTCDate(d.getUTCDate() - diff); return d;
}
async function checkAndAwardWeeklyLeaderboard() {
    try {
        if (!db) return;
        var now = new Date();
        var lastWeekDate = new Date(now.getTime() - 7 * 86400000);
        var lastWeekKey = getWeekKey(lastWeekDate);
        var already = await col('leaderboard_awards').findOne({ week_key: lastWeekKey });
        if (already) return;
        var ws = getWeekStartUTC(lastWeekDate);
        var we = new Date(ws.getTime() + 7 * 86400000);
        var posts = await col('posts').find({ created_at: { $gte: ws.toISOString(), $lt: we.toISOString() } }).toArray();
        var scores = {};
        posts.forEach(function(p) { scores[p.user_id] = (scores[p.user_id] || 0) + scorePost(p); });
        var rawSorted = Object.entries(scores).sort(function(a,b){return b[1]-a[1];});
var sorted = [];
for (var r=0; r<rawSorted.length && sorted.length<3; r++) {
    var ru = await col('users').findOne({ id: rawSorted[r][0] });
    if (ru && reg(ru)) sorted.push(rawSorted[r]);
}
var awarded = [];
for (var i=0; i<sorted.length; i++) {
    var uid = sorted[i][0];
            await col('users').updateOne({ id: uid }, { $inc: { muse_coins: 25 } });
            var u = await col('users').findOne({ id: uid });
            if (u) {
                await col('wallet_transactions').insertOne({ id: uuidv4(), user_id: uid, amount: 25, type: 'weekly_reward', description: 'Top ' + (i+1) + ' weekly Hot reward', created_at: new Date().toISOString() });
                await col('notifications').insertOne({ id: uuidv4(), user_id: uid, from_user_id: 'system', type: 'leaderboard_reward', text: '🏆 You finished #' + (i+1) + ' on last week\'s Hot leaderboard! You earned 25 Muse Coins.', is_read: false, created_at: new Date().toISOString() });
                awarded.push({ user_id: uid, tag_name: u.tag_name, rank: i+1, coins: 25 });
            }
        }
        await col('leaderboard_awards').insertOne({ week_key: lastWeekKey, awarded_users: awarded, awarded_at: new Date().toISOString() });
    } catch (err) { console.error('Weekly award error:', err.message); }
}
async function computeLeaderboard(windowName) {
    var now = new Date();
    var query = { visibility: { $ne: 'friends' } };
    if (windowName === 'today') { var s = new Date(now); s.setUTCHours(0,0,0,0); query.created_at = { $gte: s.toISOString() }; }
    else if (windowName === 'week') { var ws = getWeekStartUTC(now); query.created_at = { $gte: ws.toISOString() }; }
    var posts = await col('posts').find(query).toArray();
    var map = {};
    posts.forEach(function(p) {
        if (!map[p.user_id]) map[p.user_id] = { user_id: p.user_id, score: 0, likes: 0, comments: 0, views: 0, post_count: 0, posts: [] };
        map[p.user_id].score += scorePost(p);
        map[p.user_id].likes += (p.likes_count || 0);
        map[p.user_id].comments += (p.comments_count || 0);
        map[p.user_id].views += (p.views_count || 0);
        map[p.user_id].post_count++;
        map[p.user_id].posts.push(p);
    });
    var ranked = Object.values(map).sort(function(a,b){return b.score-a.score;}).slice(0,20);
    for (var i=0; i<ranked.length; i++) {
        var e = ranked[i];
        var u = await col('users').findOne({ id: e.user_id });
        e.tag_name = u ? u.tag_name : 'unknown';
        e.avatar = u ? u.avatar || '' : '';
        e.country_flag = u ? u.country_flag || '' : '';
        e.is_registered = reg(u);
        e.rank = i+1;
        e.score = Math.round(e.score * 10) / 10;
        var ps = e.posts.slice().sort(function(a,b){ if(a.media&&!b.media)return -1; if(!a.media&&b.media)return 1; return scorePost(b)-scorePost(a); });
        var tp = ps[0];
        e.top_post = tp ? { id: tp.id, text: tp.text || '', media: tp.media || '', media_type: tp.media_type || '', likes_count: tp.likes_count || 0, comments_count: tp.comments_count || 0, views_count: tp.views_count || 0, created_at: tp.created_at } : null;
        delete e.posts;
    }
    return { ranked: ranked, posts: posts };
}
async function getHottestAllTime() {
    var now = Date.now();
    if (hottestCache.data && (now - hottestCache.timestamp) < 60000) return hottestCache.data;
    var r = await computeLeaderboard('all');
    var data = r.ranked.length ? r.ranked[0] : null;
    hottestCache.data = data; hottestCache.timestamp = now; return data;
}

// ===== MODERATION WEBHOOK =====
app.post('/api/webhook/moderation', async (req, res) => {
    try {
        const { public_id, moderation, notification_type } = req.body;
        if (notification_type === 'moderation' && moderation && moderation.length > 0) {
            const status = moderation[0].status;
            if (status === 'rejected') {
                try { await cloudinary.uploader.destroy(public_id, { resource_type: 'image', invalidate: true }); }
                catch (e1) { try { await cloudinary.uploader.destroy(public_id, { resource_type: 'video', invalidate: true }); } catch (e2) {} }
                if (db) {
                    const badPosts = await col('posts').find({ media: { $regex: public_id, $options: 'i' } }).toArray();
                    for (const p of badPosts) { await col('posts').deleteOne({ id: p.id }); await col('likes').deleteMany({ post_id: p.id }); await col('comments').deleteMany({ post_id: p.id }); await col('bookmarks').deleteMany({ post_id: p.id }); }
                    await col('messages').deleteMany({ media: { $regex: public_id, $options: 'i' } });
                    await col('stories').deleteMany({ media: { $regex: public_id, $options: 'i' } });
                    await col('users').updateMany({ avatar: { $regex: public_id, $options: 'i' } }, { $set: { avatar: '' } });
                }
            }
        }
        res.sendStatus(200);
    } catch (err) { res.sendStatus(200); }
});

// ===== AUTH =====
app.post('/api/auto-register', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const d = req.body || {};
        let user = await col('users').findOne({ id: d.id });
        if (user) {
            await col('users').updateOne({ id: d.id }, { $set: { last_seen: new Date().toISOString(), is_online: 1 } });
            if (!user.password_hash) {
                try { var t = await createSession(user.id); setSessionCookie(res, t); } catch (e) {}
            }
            return res.json({ success: true, user: { id: user.id, tag_name: user.tag_name, country_flag: user.country_flag || '', avatar: user.avatar || '', bio: user.bio || '', muse_coins: user.muse_coins || 0, is_registered: reg(user) } });
        }
        const nu = { id: d.id, tag_name: d.tag_name, password_hash: '', email: '', phone: '', memorable_word: '', age: null, country: '', country_flag: d.country_flag || '', bio: d.bio || '', avatar: d.avatar || '', join_date: new Date().toISOString(), last_seen: new Date().toISOString(), muse_coins: 100, is_online: 1, is_live: 0, is_registered: false };
        await col('users').insertOne(nu);
        try { var t2 = await createSession(nu.id); setSessionCookie(res, t2); } catch (e) {}
        res.json({ success: true, user: { id: nu.id, tag_name: nu.tag_name, country_flag: nu.country_flag, avatar: nu.avatar, bio: nu.bio, muse_coins: nu.muse_coins, is_registered: false } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/auth/from-local', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        var id = (req.body && req.body.id) || '';
        if (!id) return res.json({ success: false, error: 'Missing id' });

        if (req.authUserId && req.authUserId === id && req.authUser) {
            return res.json({ success: true, user: { id: req.authUser.id, tag_name: req.authUser.tag_name, is_registered: reg(req.authUser) } });
        }

        var u = await col('users').findOne({ id: id });
        if (!u) return res.json({ success: false, error: 'User not found' });
        if (u.blocked) return res.json({ success: false, error: 'Account blocked' });

        if (u.password_hash && u.password_hash.length > 0) {
            return res.json({ success: false, needs_login: true });
        }

        var t = await createSession(u.id);
        setSessionCookie(res, t);
        res.json({ success: true, user: { id: u.id, tag_name: u.tag_name, is_registered: reg(u) } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/logout', async (req, res) => {
    try {
        var sid = parseCookie(req.headers.cookie, SESSION_COOKIE);
        if (sid && db) await col('sessions').deleteOne({ id: sid });
        clearSessionCookie(res);
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/register', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
const { tagName, password, email, dob, country, countryFlag, phone, memorableWord } = req.body;
if (!tagName || tagName.length < 2) return res.json({ success: false, error: 'Tag name too short' });
if (!password || password.length < 4) return res.json({ success: false, error: 'Password too short' });
if (!dob) return res.json({ success: false, error: 'Date of birth is required' });
const age = calcAge(dob);
if (age === null) return res.json({ success: false, error: 'Invalid date of birth' });
if (age < 16) return res.json({ success: false, error: 'You must be at least 16 years old to register' });
if (await col('users').findOne({ tag_name: tagName })) return res.json({ success: false, error: 'Tag name taken' });
const nu = { id: uuidv4(), tag_name: tagName, password_hash: bcrypt.hashSync(password, 10), email: email || '', phone: phone || '', memorable_word: memorableWord || '', dob: dob, age: age, country: country || '', country_flag: countryFlag || '', bio: '', avatar: '', join_date: new Date().toISOString(), last_seen: new Date().toISOString(), muse_coins: 100, is_online: 1, is_live: 0, is_registered: true };
                await col('users').insertOne(nu);
        var t = await createSession(nu.id);
        setSessionCookie(res, t);

        // Record welcome bonus in coin ledger
        try {
            await col('wallet_transactions').insertOne({
                id: uuidv4(),
                user_id: nu.id,
                amount: 100,
                type: 'welcome_bonus',
                description: 'Welcome bonus for registering on Muse Social',
                metadata: {},
                created_at: new Date().toISOString()
            });
        } catch (e) { console.warn('Welcome bonus log error:', e.message); }

        // Send welcome message from Muse Team + notification
        try {
            if (typeof ensureMuseTeamUser === 'function') await ensureMuseTeamUser();
            const welcomeText = '👋 Welcome to Muse Social, @' + tagName + '!\n\n' +
                'We are so glad you joined. Here are a few things you can do right away:\n' +
                '• Complete your profile (add a bio, hometown and social links)\n' +
                '• Add friends and share your first post to earn Muse Coins\n' +
                '• Explore Hot, Slideshow, Channels, Groups, Shops and Events\n' +
                '• Check your Wallet — you already have 100 welcome coins!\n\n' +
                'If you ever need help, go to Settings → Contact Muse Admin. Welcome to the Muse family! 🎭';
            await col('messages').insertOne({
                id: uuidv4(),
                sender_id: typeof MUSE_TEAM_ID !== 'undefined' ? MUSE_TEAM_ID : 'muse_team',
                receiver_id: nu.id,
                text: welcomeText,
                media: '',
                media_type: '',
                is_read: false,
                is_broadcast: false,
                is_welcome: true,
                created_at: new Date().toISOString()
            });
            await col('notifications').insertOne({
                id: uuidv4(),
                user_id: nu.id,
                from_user_id: typeof MUSE_TEAM_ID !== 'undefined' ? MUSE_TEAM_ID : 'muse_team',
                type: 'welcome',
                text: '👋 Welcome to Muse Social! Check your messages for a welcome note from the Muse Team.',
                is_read: false,
                created_at: new Date().toISOString()
            });
        } catch (e) { console.warn('Welcome message error:', e.message); }

        res.json({ success: true, user: { id: nu.id, tag_name: nu.tag_name, country_flag: nu.country_flag, avatar: nu.avatar, muse_coins: nu.muse_coins, is_registered: true } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/login', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { tagName, password } = req.body;
        const u = await col('users').findOne({ tag_name: tagName });
        if (!u) return res.json({ success: false, error: 'User not found' });
        if (u.blocked) return res.json({ success: false, error: 'Your account has been blocked.' });
        if (!u.password_hash || !bcrypt.compareSync(password, u.password_hash)) return res.json({ success: false, error: 'Invalid password' });
        await col('users').updateOne({ id: u.id }, { $set: { is_online: 1, last_seen: new Date().toISOString() } });
        var t = await createSession(u.id);
        setSessionCookie(res, t);
        res.json({ success: true, user: { id: u.id, tag_name: u.tag_name, country_flag: u.country_flag || '', country: u.country || '', avatar: u.avatar || '', bio: u.bio || '', muse_coins: u.muse_coins || 0, is_registered: reg(u) } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ===== POSTS =====
app.get('/api/posts', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { type, userId, authorId } = req.query;
        let query = {};
        if (type === 'slideshow') query = { slideshow: true, media: { $regex: '^https?://' }, visibility: { $ne: 'friends' }, media_type: { $in: ['image','video'] } };
        else if (type === 'friends' && userId) {
            if (!req.authUserId) return res.json({ success: false, error: 'Please sign in to continue' });
            const fships = await col('friends').find({ $or: [{ user_id: req.authUserId }, { friend_id: req.authUserId }], status: 'accepted' }).toArray();
            const ids = fships.map(f => f.user_id === req.authUserId ? f.friend_id : f.user_id); ids.push(req.authUserId);
            query.user_id = { $in: ids };
        } else if (authorId) {
            query.user_id = authorId;
            const viewer = req.authUserId;
            let isFriendOrSelf = (viewer === authorId);
            if (!isFriendOrSelf && viewer) {
                const fr = await col('friends').findOne({ $or: [{ user_id: viewer, friend_id: authorId, status:'accepted' }, { user_id: authorId, friend_id: viewer, status:'accepted' }] });
                isFriendOrSelf = !!fr;
            }
            const authorU = await col('users').findOne({ id: authorId });
            if (authorU && authorU.private_profile && !isFriendOrSelf) {
                return res.json({ success: true, posts: [], private: true });
            }
            if (!isFriendOrSelf) query.visibility = { $ne: 'friends' };
        } else query.visibility = { $ne: 'friends' };
        let posts = await col('posts').find(query).sort({ created_at: -1 }).limit(100).toArray();
        for (let p of posts) { const u = await col('users').findOne({ id: p.user_id }); p.tag_name = u ? u.tag_name : 'unknown'; p.avatar = u ? u.avatar || '' : ''; p.country_flag = u ? u.country_flag || '' : ''; p.is_registered = reg(u); if (p.views_count === undefined) p.views_count = 0; }
        res.json({ success: true, posts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/posts', withUpload(upload.fields([{ name: 'image', maxCount: 4 }, { name: 'video', maxCount: 1 }])), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, text, visibility, slideshow, watermark, gif_url, sticker } = req.body;
        if (!userId) return res.json({ success: false, error: 'User ID required' });
        let media = '', mediaType = '';
        if (req.files) {
            if (req.files.image && req.files.image.length) {
                const urls = [];
                for (const f of req.files.image) {
                    const r = await uploadToCloudinary(f.buffer, 'muse-social/images');
                    urls.push(r.secure_url);
                }
                media = urls.join(','); mediaType = 'image';
            }
            if (req.files.video && req.files.video.length) {
                const r = await uploadToCloudinary(req.files.video[0].buffer, 'muse-social/videos');
                media = r.secure_url; mediaType = 'video';
            }
        }
        if (!media && gif_url && String(gif_url).trim()) { media = String(gif_url).trim(); mediaType = 'gif'; }
        else if (!media && sticker && String(sticker).trim()) { media = String(sticker).trim(); mediaType = 'sticker'; }
        const vis = visibility || 'friends';
        const hasMedia = Boolean(media && mediaType);
        const slide = (slideshow === 'true' || slideshow === true) && hasMedia && vis !== 'friends';
        const post = {
            id: uuidv4(), user_id: userId, text: text || '', media, media_type: mediaType,
            visibility: vis, slideshow: slide, views_count: 0, created_at: new Date().toISOString(),
            likes_count: 0, comments_count: 0, shares_count: 0,
            watermark: parseWatermark(watermark)
        };
        await col('posts').insertOne(post);
        if (reg(req.authUser)) {
            await col('users').updateOne({ id: userId }, { $inc: { muse_coins: 5 } });
            await recordCoinTransaction(userId, 5, 'post_created', 'Earned 5 coins for creating a post', { post_id: post.id });
        }
        const u = await col('users').findOne({ id: userId });
        hottestCache.timestamp = 0;
        res.json({ success: true, post: { ...post, tag_name: u ? u.tag_name : 'unknown', avatar: u ? u.avatar || '' : '', country_flag: u ? u.country_flag || '' : '', is_registered: reg(u) } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/posts/view', async (req, res) => {
    try { if (!db) return res.json({ success:false, error:'Database not connected' }); const { postId }=req.body; if(!postId) return res.json({ success:false, error:'Post ID required' }); const updated=await col('posts').findOneAndUpdate({ id:postId }, { $inc:{ views_count:1 } }, { returnDocument:'after' }); if(!updated) return res.json({ success:false, error:'Post not found' }); hottestCache.timestamp=0; res.json({ success:true, views_count:updated.views_count||0 }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/post/:postId', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const post=await col('posts').findOne({ id:req.params.postId }); if(!post) return res.json({ success:false, error:'Post not found' }); const u=await col('users').findOne({ id:post.user_id }); post.tag_name=u?u.tag_name:'unknown'; post.avatar=u?u.avatar||'':''; post.country_flag=u?u.country_flag||'':''; post.is_registered=reg(u); if(post.views_count===undefined)post.views_count=0; const comments=await col('comments').find({ post_id:post.id }).sort({ created_at:1 }).toArray(); for(const c of comments){ const cu=await col('users').findOne({ id:c.user_id }); c.tag_name=cu?cu.tag_name:'?'; c.avatar=cu?cu.avatar||'':''; c.is_registered=reg(cu); } res.json({ success:true, post, comments }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/posts/report', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, postId, reason }=req.body; const post=await col('posts').findOne({ id:postId }); if(!post) return res.json({ success:false, error:'Post not found' }); const reporter=await col('users').findOne({ id:userId }); const reported=await col('users').findOne({ id:post.user_id }); if(await col('disputes').findOne({ post_id:postId, reporter_id:userId, status:'open' })) return res.json({ success:true, message:'Already reported' }); await col('disputes').insertOne({ id:uuidv4(), type:'post', post_id:postId, reporter_id:userId, reporter:reporter?reporter.tag_name:'unknown', reported_user_id:post.user_id, reported_user:reported?reported.tag_name:'unknown', reason:reason||'No reason', status:'open', created_at:new Date().toISOString() }); res.json({ success:true, message:'Post reported' }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/posts/delete', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, postId }=req.body; const result=await col('posts').deleteOne({ id:postId, user_id:userId }); if(result.deletedCount===0) return res.json({ success:false, error:'Post not found' }); await col('likes').deleteMany({ post_id:postId }); await col('comments').deleteMany({ post_id:postId }); await col('bookmarks').deleteMany({ post_id:postId }); hottestCache.timestamp=0; res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/posts/hot', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); await checkAndAwardWeeklyLeaderboard(); var w=req.query.window||'today'; if(!['today','week','all'].includes(w)) w='today'; var r=await computeLeaderboard(w); var tc={}; r.posts.forEach(function(p){ ((p.text||'').match(/#[\w-]+/g)||[]).forEach(function(t){ var c=t.toLowerCase(); tc[c]=(tc[c]||0)+1; }); }); var trending=Object.entries(tc).sort(function(a,b){return b[1]-a[1];}).slice(0,15).map(function(e){return {tag:e[0],count:e[1]};}); var hottest=await getHottestAllTime(); res.json({ success:true, window:w, leaderboard:r.ranked, trending_tags:trending, hottest_all_time:hottest }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/posts/tag', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); var tag=(req.query.tag||'').trim(); if(!tag) return res.json({ success:false, error:'Tag required' }); var pat=tag.startsWith('#')?tag:'#'+tag; var rx=new RegExp(escapeRegex(pat),'i'); var posts=await col('posts').find({ text:rx, visibility:{ $ne:'friends' } }).sort({ created_at:-1 }).limit(30).toArray(); for(var p of posts){ var u=await col('users').findOne({ id:p.user_id }); p.tag_name=u?u.tag_name:'unknown'; p.avatar=u?u.avatar||'':''; p.country_flag=u?u.country_flag||'':''; p.is_registered=reg(u); } res.json({ success:true, posts }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== LIKES / COMMENTS =====
app.post('/api/like', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, postId }=req.body; const ex=await col('likes').findOne({ user_id:userId, post_id:postId }); if(ex){ await col('likes').deleteOne({ user_id:userId, post_id:postId }); await col('posts').updateOne({ id:postId },{ $inc:{ likes_count:-1 } }); hottestCache.timestamp=0; return res.json({ success:true, liked:false }); } await col('likes').insertOne({ user_id:userId, post_id:postId, created_at:new Date().toISOString() }); await col('posts').updateOne({ id:postId },{ $inc:{ likes_count:1 } }); hottestCache.timestamp=0; const post=await col('posts').findOne({ id:postId }); if(post && post.user_id!==userId){ const liker=await col('users').findOne({ id:userId }); await col('notifications').insertOne({ id:uuidv4(), user_id:post.user_id, from_user_id:userId, type:'like', post_id:postId, text:(liker?liker.tag_name:'Someone')+' liked your post', is_read:false, created_at:new Date().toISOString() }); } res.json({ success:true, liked:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/comments', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, postId, text }=req.body; if(!text||text.length>300) return res.json({ success:false, error:'Invalid comment' }); const comment={ id:uuidv4(), user_id:userId, post_id:postId, text, created_at:new Date().toISOString() }; await col('comments').insertOne(comment); await col('posts').updateOne({ id:postId },{ $inc:{ comments_count:1 } }); hottestCache.timestamp=0; const post=await col('posts').findOne({ id:postId }); if(post && post.user_id!==userId){ const commenter=await col('users').findOne({ id:userId }); await col('notifications').insertOne({ id:uuidv4(), user_id:post.user_id, from_user_id:userId, type:'comment', post_id:postId, text:(commenter?commenter.tag_name:'Someone')+' commented on your post', is_read:false, created_at:new Date().toISOString() }); } const u=await col('users').findOne({ id:userId }); res.json({ success:true, comment:{ ...comment, tag_name:u?u.tag_name:'?', avatar:u?u.avatar||'':'', is_registered:reg(u) } }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/comments', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, postId, text, gif_url, sticker } = req.body;
        if ((!text || !String(text).trim()) && !gif_url && !sticker) return res.json({ success: false, error: 'Comment required' });
        if (text && String(text).length > 300) return res.json({ success: false, error: 'Comment too long' });
        const comment = {
            id: uuidv4(), user_id: userId, post_id: postId,
            text: text || '', gif_url: gif_url || '', sticker: sticker || '',
            created_at: new Date().toISOString()
        };
        await col('comments').insertOne(comment);
        await col('posts').updateOne({ id: postId }, { $inc: { comments_count: 1 } });
        hottestCache.timestamp = 0;
        const post = await col('posts').findOne({ id: postId });
        if (post && post.user_id !== userId) {
            const commenter = await col('users').findOne({ id: userId });
            await col('notifications').insertOne({ id: uuidv4(), user_id: post.user_id, from_user_id: userId, type: 'comment', post_id: postId, text: (commenter ? commenter.tag_name : 'Someone') + ' commented on your post', is_read: false, created_at: new Date().toISOString() });
        }
        const u = await col('users').findOne({ id: userId });
        res.json({ success: true, comment: { ...comment, tag_name: u ? u.tag_name : '?', avatar: u ? u.avatar || '' : '', is_registered: reg(u) } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ===== FRIENDS =====
app.get('/api/friends/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const friends=await col('friends').find({ $or:[{ user_id:req.params.userId },{ friend_id:req.params.userId }], status:'accepted' }).toArray();
        const result=[];
        for(const f of friends){ const fid=f.user_id===req.params.userId?f.friend_id:f.user_id; const u=await col('users').findOne({ id:fid }); result.push({ id:fid, tag_name:u?u.tag_name:'?', avatar:u?u.avatar||'':'', country_flag:u?u.country_flag||'':'', is_online:u?u.is_online:0, friends_since:f.created_at, is_registered:reg(u) }); }
        res.json({ success:true, friends:result });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/friends/request', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, friendTagName }=req.body; const friend=await col('users').findOne({ tag_name:friendTagName }); if(!friend) return res.json({ success:false, error:'User not found' }); if(friend.id===userId) return res.json({ success:false, error:'Cannot add yourself' }); if(await col('friends').findOne({ $or:[{ user_id:userId, friend_id:friend.id },{ user_id:friend.id, friend_id:userId }] })) return res.json({ success:false, error:'Already friends' }); await col('friends').insertOne({ id:uuidv4(), user_id:userId, friend_id:friend.id, status:'pending', created_at:new Date().toISOString() }); const rq=await col('users').findOne({ id:userId }); await col('notifications').insertOne({ id:uuidv4(), user_id:friend.id, from_user_id:userId, type:'friend_request', text:(rq?rq.tag_name:'Someone')+' sent you a friend request', is_read:false, created_at:new Date().toISOString() }); res.json({ success:true, message:'Friend request sent' }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/friends/respond', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { userId, friendId, action }=req.body;
        if (action === 'unfriend') {
            await col('friends').deleteMany({ $or: [ { user_id: userId, friend_id: friendId }, { user_id: friendId, friend_id: userId } ] });
            return res.json({ success:true });
        }
        if(action==='accept') await col('friends').updateOne({ user_id:friendId, friend_id:userId, status:'pending' },{ $set:{ status:'accepted' } });
        else await col('friends').deleteMany({ user_id:friendId, friend_id:userId, status:'pending' });
        await col('notifications').deleteMany({ user_id:userId, from_user_id:friendId, type:'friend_request' });
        res.json({ success:true });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== MESSAGES =====
app.get('/api/messages/:userId/:friendId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const msgs=await col('messages').find({ $or:[{ sender_id:req.params.userId, receiver_id:req.params.friendId },{ sender_id:req.params.friendId, receiver_id:req.params.userId }] }).sort({ created_at:1 }).limit(200).toArray();
        for(const m of msgs){ const u=await col('users').findOne({ id:m.sender_id }); m.sender_name=u?u.tag_name:'?'; m.sender_avatar=u?u.avatar||'':''; m.sender_is_registered=reg(u); }
        await col('messages').updateMany({ receiver_id:req.params.userId, sender_id:req.params.friendId },{ $set:{ is_read:true } });
        res.json({ success:true, messages:msgs });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/messages', withUpload(upload.fields([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }, { name: 'audio', maxCount: 1 }])), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { senderId, receiverId, text, watermark, gif_url, sticker } = req.body;
        let media = '', mediaType = '';
        if (req.files) {
            if (req.files.image && req.files.image.length) { const r = await uploadToCloudinary(req.files.image[0].buffer, 'muse-social/messages'); media = r.secure_url; mediaType = 'image'; }
            if (req.files.video && req.files.video.length) { const r = await uploadToCloudinary(req.files.video[0].buffer, 'muse-social/messages'); media = r.secure_url; mediaType = 'video'; }
            if (req.files.audio && req.files.audio.length) { const af = req.files.audio[0]; const r = await uploadAudioToCloudinary(af.buffer, af.mimetype); media = r.secure_url; mediaType = 'audio'; }
        }
        if (!media && gif_url && String(gif_url).trim()) { media = String(gif_url).trim(); mediaType = 'gif'; }
        else if (!media && sticker && String(sticker).trim()) { media = String(sticker).trim(); mediaType = 'sticker'; }
        const msg = {
            id: uuidv4(), sender_id: senderId, receiver_id: receiverId, text: text || '',
            media, media_type: mediaType, is_read: false, created_at: new Date().toISOString(),
            watermark: parseWatermark(watermark)
        };
        await col('messages').insertOne(msg);
        const u = await col('users').findOne({ id: senderId });
        msg.sender_name = u ? u.tag_name : '?';
        msg.sender_avatar = u ? u.avatar || '' : '';
        msg.sender_is_registered = reg(u);
        res.json({ success: true, message: msg });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/conversations/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const uid=req.params.userId;
        const msgs=await col('messages').find({ $or:[{ sender_id:uid },{ receiver_id:uid }] }).toArray();
        const involved={}; msgs.forEach(m=>{ if(m.sender_id===uid) involved[m.receiver_id]=true; if(m.receiver_id===uid) involved[m.sender_id]=true; });
        const convs=[];
        for(const otherId of Object.keys(involved)){
            const u=await col('users').findOne({ id:otherId });
            const last=await col('messages').findOne({ $or:[{ sender_id:uid, receiver_id:otherId },{ sender_id:otherId, receiver_id:uid }] },{ sort:{ created_at:-1 } });
            const unread=await col('messages').countDocuments({ receiver_id:uid, sender_id:otherId, is_read:false });
            const mediaLabels = { audio:'🎤 Voice message', image:'📷 Photo', video:'🎬 Video', gif:'GIF', sticker:'Sticker' };
           convs.push({
    other_user_id:otherId,
    tag_name:u?u.tag_name:'?',
    avatar:u?u.avatar||'':'',
    is_online:u?u.is_online:0,
    is_registered:reg(u),
    last_message:last?(last.media?(mediaLabels[last.media_type]||'📎 Media'):last.text):'Start chatting',
    last_time:last?last.created_at:'1970-01-01T00:00:00.000Z',
    unread
});
        }
        convs.sort(function(a,b){ return new Date(b.last_time) - new Date(a.last_time); });
        res.json({ success:true, conversations:convs });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/messages/delete', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, messageId }=req.body; await col('messages').deleteOne({ id:messageId, sender_id:userId }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/messages/delete-conversation', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, friendId }=req.body; await col('messages').deleteMany({ $or:[{ sender_id:userId, receiver_id:friendId },{ sender_id:friendId, receiver_id:userId }] }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== PROFILE / SETTINGS =====
app.get('/api/profile/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        let u=await col('users').findOne({ id:req.params.userId });
        if(!u) u=await col('users').findOne({ tag_name:{ $regex:'^'+escapeRegex(req.params.userId)+'$', $options:'i' } });
        if(!u) return res.json({ success:false, error:'User not found' });
        const viewer = req.authUserId;
        let isFriend = (viewer === u.id);
        if (!isFriend && viewer) {
            const fr = await col('friends').findOne({ $or: [{ user_id: viewer, friend_id: u.id, status:'accepted' }, { user_id: u.id, friend_id: viewer, status:'accepted' }] });
            isFriend = !!fr;
        }
        const priv = !!u.private_profile;
        const canView = !priv || isFriend;
        const postCount = canView ? await col('posts').countDocuments({ user_id: u.id }) : 0;
        const friendCount = await col('friends').countDocuments({ $or: [{ user_id: u.id }, { friend_id: u.id }], status:'accepted' });
        res.json({ success:true, user:{ id:u.id, tag_name:u.tag_name, avatar:u.avatar||'', bio:u.bio||'', hometown: u.hometown || '', snapchat: u.snapchat || '', tiktok: u.tiktok || '', twitter: u.twitter || '',
instagram: u.instagram || '', facebook: u.facebook || '', country:u.country||'', country_flag:u.country_flag||'', join_date:u.join_date, muse_coins:u.muse_coins||0, is_registered:reg(u), private_profile: priv }, stats:{ posts:postCount, friends:friendCount }, can_view_posts: canView, is_friend: isFriend, is_self: viewer === u.id });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/profile/update', withUpload(upload.single('avatar')), async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { userId, bio, tagName, countryFlag, country, email, phone, memorableWord, privateProfile, snapchat, tiktok, twitter, instagram, facebook, hometown }=req.body;
        const update={ is_registered:true };
        if (privateProfile!==undefined) update.private_profile = (privateProfile === true || privateProfile === 'true');
        if (req.file) { const r=await uploadToCloudinary(req.file.buffer,'muse-social/avatars'); update.avatar=r.secure_url; }
        if (bio!==undefined) update.bio=bio;
        if (tagName) { if(await col('users').findOne({ tag_name:tagName, id:{ $ne:userId } })) return res.json({ success:false, error:'Tag name already taken' }); update.tag_name=tagName; }
        if (countryFlag!==undefined) update.country_flag=countryFlag;
        if (country!==undefined) update.country=country;
        if (email!==undefined) update.email=email;
        if (phone!==undefined) update.phone=phone;
        if (memorableWord!==undefined) update.memorable_word=memorableWord;
        if (hometown !== undefined) update.hometown = hometown;
        if (snapchat !== undefined) update.snapchat = snapchat;
if (tiktok !== undefined) update.tiktok = tiktok;
if (twitter !== undefined) update.twitter = twitter;
if (instagram !== undefined) update.instagram = instagram;
if (facebook !== undefined) update.facebook = facebook;
        await col('users').updateOne({ id:userId },{ $set:update });
        const u=await col('users').findOne({ id:userId });
        res.json({ success:true, user:{ id:u.id, tag_name:u.tag_name, avatar:u.avatar||'', bio:u.bio||'', hometown: u.hometown || '', snapchat: u.snapchat || '', tiktok: u.tiktok || '', twitter: u.twitter || '',
instagram: u.instagram || '', facebook: u.facebook || '', country:u.country||'', country_flag:u.country_flag||'', muse_coins:u.muse_coins||0, email:u.email||'', phone:u.phone||'', memorable_word:u.memorable_word||'', is_registered:reg(u), private_profile: !!u.private_profile } });
    } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/account/recovery/:userId', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success: false, error: 'Please sign in to continue' });
        var u = await col('users').findOne({ id: req.params.userId });
        if (!u) return res.json({ success: false, error: 'User not found' });
        res.json({ success: true, email: u.email || '', phone: u.phone || '', memorable_word: u.memorable_word || '' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/settings/password', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, currentPassword, newPassword }=req.body; const u=await col('users').findOne({ id:userId }); if(!u) return res.json({ success:false, error:'User not found' }); if(!newPassword||newPassword.length<4) return res.json({ success:false, error:'Password too short' }); if(u.password_hash && u.password_hash.length>0){ if(!currentPassword||!bcrypt.compareSync(currentPassword,u.password_hash)) return res.json({ success:false, error:'Wrong current password' }); } await col('users').updateOne({ id:userId },{ $set:{ password_hash:bcrypt.hashSync(newPassword,10), is_registered:true } }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== NOTIFICATIONS =====
app.get('/api/notifications/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const ns=await col('notifications').find({ user_id:req.params.userId }).sort({ created_at:-1 }).limit(50).toArray(); for(const n of ns){ const u=await col('users').findOne({ id:n.from_user_id }); n.from_tag_name=u?u.tag_name:''; n.from_avatar=u?u.avatar||'':''; n.from_is_registered=reg(u); } const unread=await col('notifications').countDocuments({ user_id:req.params.userId, is_read:false }); res.json({ success:true, notifications:ns, unread });
    } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/notifications/read', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, notificationId }=req.body; if(notificationId) await col('notifications').updateOne({ id:notificationId, user_id:userId },{ $set:{ is_read:true } }); else await col('notifications').updateMany({ user_id:userId },{ $set:{ is_read:true } }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== SEARCH / BOOKMARKS / WALLET =====
app.get('/api/search', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const q=(req.query.q||'').trim();
        if(!q) return res.json({ success:true, users:[], posts:[], channels:[], shops:[], groups:[] });
        const qNoHash=q.startsWith('#')?q.substring(1):q;
        const rxQ = new RegExp(escapeRegex(qNoHash), 'i');
        const rxFull = new RegExp(escapeRegex(q), 'i');
        const viewer = req.authUserId || '';

        const users=await col('users').find({ tag_name:rxQ }).limit(20).toArray();
        const ids=users.map(u=>u.id);
        const pq={ visibility:{ $ne:'friends' }, $or:[{ text:rxFull },{ text:rxQ }] };
        if(ids.length) pq.$or.push({ user_id:{ $in:ids } });
        const posts=await col('posts').find(pq).sort({ created_at:-1 }).limit(30).toArray();
        for(const p of posts){ const u=await col('users').findOne({ id:p.user_id }); p.tag_name=u?u.tag_name:'unknown'; p.avatar=u?u.avatar||'':''; p.country_flag=u?u.country_flag||'':''; p.is_registered=reg(u); }

        const channelsRaw = await col('channels').find({ $or: [ { name: rxQ }, { bio: rxQ }, { category: rxQ } ] }).limit(10).toArray();
        const channels = [];
        for (const c of channelsRaw) {
            const o = await col('users').findOne({ id: c.user_id });
            channels.push({ id: c.id, name: c.name, bio: c.bio || '', avatar: c.avatar || '', category: c.category || 'General', owner_tag: o ? o.tag_name : 'unknown', owner_avatar: o ? o.avatar || '' : '', owner_is_registered: reg(o), user_id: c.user_id });
        }

        const shopsRaw = await col('shops').find({ $or: [ { name: rxQ }, { bio: rxQ }, { category: rxQ } ] }).limit(10).toArray();
        const shops = [];
        for (const s of shopsRaw) {
            const o = await col('users').findOne({ id: s.user_id });
            shops.push({ id: s.id, name: s.name, bio: s.bio || '', avatar: s.avatar || '', category: s.category || 'General', owner_tag: o ? o.tag_name : 'unknown', owner_avatar: o ? o.avatar || '' : '', owner_is_registered: reg(o), user_id: s.user_id });
        }

        const groupsRaw = await col('groups').find({ $or: [ { name: rxQ }, { description: rxQ } ] }).limit(15).toArray();
        const groups = [];
        for (const g of groupsRaw) {
            if ((g.privacy || 'public') === 'private' && !(g.members || []).includes(viewer)) continue;
            const cr = await col('users').findOne({ id: g.creator_id });
            groups.push({ id: g.id, name: g.name, description: g.description || '', image: g.image || '', privacy: g.privacy || 'public', member_count: (g.members || []).length, creator_name: cr ? cr.tag_name : 'unknown', creator_id: g.creator_id, is_member: (g.members || []).includes(viewer) });
        }

        res.json({ success:true,
            users: users.map(u=>({ id:u.id, tag_name:u.tag_name, avatar:u.avatar||'', country_flag:u.country_flag||'', is_registered:reg(u) })),
            posts, channels, shops, groups
        });
    } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/bookmarks', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, postId }=req.body; const ex=await col('bookmarks').findOne({ user_id:userId, post_id:postId }); if(ex){ await col('bookmarks').deleteOne({ user_id:userId, post_id:postId }); return res.json({ success:true, bookmarked:false }); } await col('bookmarks').insertOne({ user_id:userId, post_id:postId, created_at:new Date().toISOString() }); res.json({ success:true, bookmarked:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/bookmarks/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const bms=await col('bookmarks').find({ user_id:req.params.userId }).sort({ created_at:-1 }).toArray(); const posts=[]; for(const b of bms){ const p=await col('posts').findOne({ id:b.post_id }); if(p){ const u=await col('users').findOne({ id:p.user_id }); p.tag_name=u?u.tag_name:'unknown'; p.avatar=u?u.avatar||'':''; p.country_flag=u?u.country_flag||'':''; p.is_registered=reg(u); posts.push(p); } } res.json({ success:true, posts });
    } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/wallet/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const u=await col('users').findOne({ id:req.params.userId }); const ts=await col('wallet_transactions').find({ user_id:req.params.userId }).sort({ created_at:-1 }).limit(50).toArray(); res.json({ success:true, balance:u?(u.muse_coins||0):0, transactions:ts });
    } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/wallet/send', async (req, res) => {
    try { if(!db) if (!reg(req.authUser)) return res.json({ success:false, error:'Please register your account to send Muse Coins' });return res.json({ success:false, error:'Database not connected' }); const { fromUserId, toTagName, amount }=req.body; const amt=parseInt(amount); const sender=await col('users').findOne({ id:fromUserId }); if(!sender||(sender.muse_coins||0)<amt) return res.json({ success:false, error:'Insufficient coins' }); const rec=await col('users').findOne({ tag_name:toTagName }); if(!rec) return res.json({ success:false, error:'User not found' }); await col('users').updateOne({ id:fromUserId },{ $inc:{ muse_coins:-amt } }); await col('users').updateOne({ id:rec.id },{ $inc:{ muse_coins:amt } }); await col('wallet_transactions').insertOne({ id:uuidv4(), user_id:fromUserId, amount:-amt, type:'send', description:'Sent to '+rec.tag_name, created_at:new Date().toISOString() }); await col('wallet_transactions').insertOne({ id:uuidv4(), user_id:rec.id, amount:amt, type:'receive', description:'Received from '+sender.tag_name, created_at:new Date().toISOString() }); res.json({ success:true, newBalance:(sender.muse_coins||0)-amt }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== STORIES =====
app.post('/api/stories', withUpload(upload.single('story')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, type, text, filter, sticker, gif_url, watermark } = req.body;
        if (!userId) return res.json({ success: false, error: 'User ID required' });
        let media = '', mediaType = 'text';
        if (req.file) {
            const r = await uploadToCloudinary(req.file.buffer, 'muse-social/stories');
            media = r.secure_url;
            mediaType = (req.file.mimetype || '').startsWith('video/') ? 'video' : 'image';
        } else if (gif_url && String(gif_url).trim()) {
            media = String(gif_url).trim(); mediaType = 'gif';
        } else if (sticker && String(sticker).trim()) {
            media = String(sticker).trim(); mediaType = 'sticker';
        } else if (type === 'text' || text) {
            if (!text || !text.trim()) return res.json({ success: false, error: 'Story text required' });
            mediaType = 'text';
        } else {
            return res.json({ success: false, error: 'No story uploaded' });
        }
        const story = {
            id: uuidv4(), user_id: userId, media, media_type: mediaType,
            text: text || '', filter: filter || 'none',
            sticker: sticker || '', gif_url: gif_url || '',
            watermark: parseWatermark(watermark),
            created_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 86400000).toISOString()
        };
        await col('stories').insertOne(story);
        res.json({ success: true, story });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/stories/delete', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, storyId }=req.body; const r=await col('stories').deleteOne({ id:storyId, user_id:userId }); res.json({ success:true, deleted:r.deletedCount||0 }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/stories/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const now=new Date(); const ids=[req.params.userId]; const fs=await col('friends').find({ $or:[{ user_id:req.params.userId },{ friend_id:req.params.userId }], status:'accepted' }).toArray(); fs.forEach(f=>ids.push(f.user_id===req.params.userId?f.friend_id:f.user_id)); const stories=await col('stories').find({ user_id:{ $in:ids }, expires_at:{ $gt:now.toISOString() } }).sort({ created_at:-1 }).toArray(); for(const s of stories){ const u=await col('users').findOne({ id:s.user_id }); s.tag_name=u?u.tag_name:'unknown'; s.avatar=u?u.avatar||'':''; s.is_registered=reg(u); } res.json({ success:true, stories });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== WEB SEARCH =====
app.get('/api/websearch', async (req, res) => {
    try { const q=(req.query.q||'').trim(); if(!q) return res.json({ success:true, results:[] }); const results=[]; try { const r=await fetch('https://api.duckduckgo.com/?q='+encodeURIComponent(q)+'&format=json&no_html=1&skip_disambig=1',{headers:{'User-Agent':'MuseSocial/1.0'}}); const d=await r.json(); if(d.AbstractText&&d.AbstractURL) results.push({ title:d.Heading||q, url:d.AbstractURL, snippet:d.AbstractText, source:d.AbstractSource||'DuckDuckGo' }); if(Array.isArray(d.RelatedTopics)) d.RelatedTopics.forEach(function(t){ if(t.FirstURL&&t.Text) results.push({ title:t.Text.split(' - ')[0], url:t.FirstURL, snippet:t.Text, source:'DuckDuckGo' }); else if(t.Topics) t.Topics.forEach(function(tt){ if(tt.FirstURL&&tt.Text) results.push({ title:tt.Text.split(' - ')[0], url:tt.FirstURL, snippet:tt.Text, source:'DuckDuckGo' }); }); }); } catch(e){} results.push({ title:q+' — Google Search', url:'https://www.google.com/search?q='+encodeURIComponent(q), snippet:'Search with Google', source:'Google' }); results.push({ title:q+' — Bing Search', url:'https://www.bing.com/search?q='+encodeURIComponent(q), snippet:'Search with Bing', source:'Bing' }); results.push({ title:q+' — DuckDuckGo', url:'https://duckduckgo.com/?q='+encodeURIComponent(q), snippet:'Search with DuckDuckGo', source:'DuckDuckGo' }); results.push({ title:q+' on YouTube', url:'https://www.youtube.com/results?search_query='+encodeURIComponent(q), snippet:'Search YouTube', source:'YouTube' }); res.json({ success:true, results:results.slice(0,20) }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== CHANNELS =====
async function formatChannel(c, uid) {
    const o = await col('users').findOne({ id: c.user_id });
    const sc = await col('channel_subscriptions').countDocuments({ channel_id: c.id });
    const pc = await col('channel_posts').countDocuments({ channel_id: c.id });
    const sub = uid ? await col('channel_subscriptions').findOne({ channel_id: c.id, user_id: uid }) : null;
    return { id: c.id, user_id: c.user_id, owner_tag: o ? o.tag_name : 'unknown', owner_avatar: o ? o.avatar || '' : '', owner_is_registered: reg(o), name: c.name, bio: c.bio || '', avatar: c.avatar || '', category: c.category || 'General', subscriber_count: sc, post_count: pc, is_subscribed: !!sub, is_owner: c.user_id === uid };
}

app.get('/api/channels', async (req, res) => {
    try {
        if (!db) return res.json({ success:false, error:'Database not connected' });
        const uid = req.query.userId || '';
        const q = (req.query.q || '').trim().toLowerCase();
        const category = (req.query.category || '').trim();
        const mine = req.query.mine === '1';
        const channels = await col('channels').find({}).sort({ created_at:-1 }).toArray();
        const out = [];
        for (const c of channels) {
            if (mine && c.user_id !== uid) continue;
            const fc = await formatChannel(c, uid);
            if (category && fc.category !== category) continue;
            if (q) {
                const hay = (fc.name + ' ' + fc.bio + ' ' + fc.category + ' ' + fc.owner_tag).toLowerCase();
                if (!hay.includes(q)) continue;
            }
            out.push(fc);
        }
        res.json({ success:true, channels:out });
    } catch (err) { res.json({ success:false, error:err.message }); }
});

app.get('/api/channels/subscribed/:userId', async (req, res) => {
    try {
        if (!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const uid = req.params.userId;
        const q = (req.query.q || '').trim().toLowerCase();
        const category = (req.query.category || '').trim();
        const subs = await col('channel_subscriptions').find({ user_id:uid }).toArray();
        const out = [];
        for (const s of subs) {
            const c = await col('channels').findOne({ id:s.channel_id });
            if (!c) continue;
            const fc = await formatChannel(c, uid);
            fc.is_subscribed = true;
            if (category && fc.category !== category) continue;
            if (q) {
                const hay = (fc.name + ' ' + fc.bio + ' ' + fc.category + ' ' + fc.owner_tag).toLowerCase();
                if (!hay.includes(q)) continue;
            }
            out.push(fc);
        }
        res.json({ success:true, channels:out });
    } catch (err) { res.json({ success:false, error:err.message }); }
});

app.get('/api/channels/mine/:userId', async (req, res) => {
    try {
        if (!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const uid = req.params.userId;
        const q = (req.query.q || '').trim().toLowerCase();
        const category = (req.query.category || '').trim();
        const channels = await col('channels').find({ user_id:uid }).sort({ created_at:-1 }).toArray();
        const out = [];
        for (const c of channels) {
            const fc = await formatChannel(c, uid);
            if (category && fc.category !== category) continue;
            if (q) {
                const hay = (fc.name + ' ' + fc.bio + ' ' + fc.category).toLowerCase();
                if (!hay.includes(q)) continue;
            }
            out.push(fc);
        }
        res.json({ success:true, channels:out });
    } catch (err) { res.json({ success:false, error:err.message }); }
});

app.post('/api/channels', withUpload(upload.single('avatar')), async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { userId, name, bio, category }=req.body;
        if(!userId||!name||!name.trim()) return res.json({ success:false, error:'Channel name required' });
        let avatar=''; if(req.file){ const r=await uploadToCloudinary(req.file.buffer,'muse-social/channels'); avatar=r.secure_url; }
        const channel={ id:uuidv4(), user_id:userId, name:name.trim(), bio:bio||'', avatar, category:category||'General', created_at:new Date().toISOString() };
        await col('channels').insertOne(channel);
        res.json({ success:true, channel });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.put('/api/channels/:id', withUpload(upload.single('avatar')), async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const c=await col('channels').findOne({ id:req.params.id });
        if(!c) return res.json({ success:false, error:'Channel not found' });
        const { userId, name, bio, category }=req.body;
        if(c.user_id!==userId) return res.json({ success:false, error:'Only the owner can edit' });
        const update={};
        if(name&&name.trim()) update.name=name.trim();
        if(bio!==undefined) update.bio=bio;
        if(category) update.category=category;
        if(req.file){ const r=await uploadToCloudinary(req.file.buffer,'muse-social/channels'); update.avatar=r.secure_url; }
        await col('channels').updateOne({ id:c.id },{ $set:update });
        res.json({ success:true });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/channels/:id', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const uid=req.query.userId||'';
        const c=await col('channels').findOne({ id:req.params.id });
        if(!c) return res.json({ success:false, error:'Channel not found' });
        res.json({ success:true, channel: await formatChannel(c, uid) });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/channels/:id/subscribe', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { userId }=req.body; const c=await col('channels').findOne({ id:req.params.id });
        if(!c) return res.json({ success:false, error:'Channel not found' });
        if(c.user_id===userId) return res.json({ success:false, error:'Cannot subscribe to your own channel' });
        const ex=await col('channel_subscriptions').findOne({ channel_id:c.id, user_id:userId });
        let subscribed;
        if(ex){ await col('channel_subscriptions').deleteOne({ channel_id:c.id, user_id:userId }); subscribed=false; }
        else { await col('channel_subscriptions').insertOne({ id:uuidv4(), channel_id:c.id, user_id:userId, created_at:new Date().toISOString() }); subscribed=true; const u=await col('users').findOne({ id:userId }); await col('notifications').insertOne({ id:uuidv4(), user_id:c.user_id, from_user_id:userId, channel_id:c.id, type:'channel_subscribe', text:(u?u.tag_name:'Someone')+' subscribed to your channel '+c.name, is_read:false, created_at:new Date().toISOString() }); }
        const sc=await col('channel_subscriptions').countDocuments({ channel_id:c.id });
        res.json({ success:true, subscribed, subscriber_count:sc });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/channels/:id/posts', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const vid=req.query.viewerId||''; const q=(req.query.q||'').trim().toLowerCase(); const category=(req.query.category||'').trim();
        const c=await col('channels').findOne({ id:req.params.id });
        if(!c) return res.json({ success:false, error:'Channel not found' });
        let posts=await col('channel_posts').find({ channel_id:c.id }).sort({ created_at:-1 }).limit(100).toArray();
        if(category) posts=posts.filter(p=>(p.category||'General')===category);
        if(q) posts=posts.filter(p=>((p.title||'')+' '+(p.description||'')+' '+(p.category||'')).toLowerCase().includes(q));
        for(const p of posts){ if(vid) p.liked=!!(await col('channel_likes').findOne({ channel_post_id:p.id, user_id:vid })); else p.liked=false; }
        res.json({ success:true, posts });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/channels/:id/posts', withUpload(upload.single('media')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, title, description, category, gif_url, sticker, watermark } = req.body;
        const c = await col('channels').findOne({ id: req.params.id });
        if (!c) return res.json({ success: false, error: 'Channel not found' });
        if (c.user_id !== userId) return res.json({ success: false, error: 'Only the channel owner can post' });
        let media = '', mediaType = '';
        if (req.file) {
            const r = await uploadToCloudinary(req.file.buffer, 'muse-social/channel-posts');
            media = r.secure_url;
            mediaType = (req.file.mimetype || '').startsWith('video/') ? 'video' : 'image';
        } else if (gif_url && String(gif_url).trim()) {
            media = String(gif_url).trim(); mediaType = 'gif';
        } else if (sticker && String(sticker).trim()) {
            media = String(sticker).trim(); mediaType = 'sticker';
        } else {
            return res.json({ success: false, error: 'Media file, GIF or sticker required' });
        }
        const post = {
            id: uuidv4(), channel_id: c.id, title: title || '', description: description || '',
            category: category || 'General', media, media_type: mediaType,
            watermark: parseWatermark(watermark),
            views_count: 0, likes_count: 0, created_at: new Date().toISOString()
        };
        await col('channel_posts').insertOne(post);
        res.json({ success: true, post });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/channel-videos', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const viewerId = req.query.viewerId || '';
        const q = (req.query.q || '').trim().toLowerCase();
        const category = (req.query.category || '').trim();
        const channelId = req.query.channelId || '';
        const query = { media_type: 'video' };
        if (channelId) query.channel_id = channelId;
        let posts = await col('channel_posts').find(query).sort({ created_at: -1 }).limit(150).toArray();
        if (category) posts = posts.filter(p => (p.category || 'General') === category);
        if (q) posts = posts.filter(p => ((p.title || '') + ' ' + (p.description || '') + ' ' + (p.category || '')).toLowerCase().includes(q));
        const out = [];
        for (const p of posts) {
            const c = await col('channels').findOne({ id: p.channel_id });
            if (!c) continue;
            const o = await col('users').findOne({ id: c.user_id });
            p.channel_name = c.name;
            p.channel_avatar = c.avatar || '';
            p.channel_owner_id = c.user_id;
            p.channel_owner_tag = o ? o.tag_name : 'unknown';
            p.channel_owner_avatar = o ? o.avatar || '' : '';
            p.channel_owner_is_registered = reg(o);
            if (viewerId) p.liked = !!(await col('channel_likes').findOne({ channel_post_id: p.id, user_id: viewerId }));
            else p.liked = false;
            out.push(p);
        }
        res.json({ success: true, videos: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/channels/posts/:postId/view', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const post=await col('channel_posts').findOne({ id:req.params.postId }); if(!post) return res.json({ success:false, error:'Post not found' }); const c=await col('channels').findOne({ id:post.channel_id }); if(!c) return res.json({ success:false, error:'Channel not found' }); if(userId && userId!==c.user_id){ const already=await col('channel_views').findOne({ channel_post_id:post.id, user_id:userId }); if(!already){ await col('channel_views').insertOne({ id:uuidv4(), channel_post_id:post.id, user_id:userId, created_at:new Date().toISOString() }); await col('channel_posts').updateOne({ id:post.id },{ $inc:{ views_count:1 } }); const ownerU = await col('users').findOne({ id: c.user_id });
if (ownerU && reg(ownerU)) {
    await col('users').updateOne({ id:c.user_id },{ $inc:{ muse_coins:1 } });
    await recordCoinTransaction(c.user_id, 1, 'channel_view', 'View reward: channel post', { post_id: post.id, viewer_id: userId });
} } } const upd=await col('channel_posts').findOne({ id:post.id }); res.json({ success:true, views_count:upd?upd.views_count:post.views_count }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/channels/posts/:postId/like', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const post=await col('channel_posts').findOne({ id:req.params.postId }); if(!post) return res.json({ success:false, error:'Post not found' }); const c=await col('channels').findOne({ id:post.channel_id }); if(!c) return res.json({ success:false, error:'Channel not found' }); const ex=await col('channel_likes').findOne({ channel_post_id:post.id, user_id:userId }); let liked; if(ex){ await col('channel_likes').deleteOne({ channel_post_id:post.id, user_id:userId }); await col('channel_posts').updateOne({ id:post.id },{ $inc:{ likes_count:-1 } }); await col('users').updateOne({ id:c.user_id, muse_coins:{ $gte:2 } },{ $inc:{ muse_coins:-2 } }); liked=false; } else { await col('channel_likes').insertOne({ id:uuidv4(), channel_post_id:post.id, user_id:userId, created_at:new Date().toISOString() }); await col('channel_posts').updateOne({ id:post.id },{ $inc:{ likes_count:1 } });const ownerU = await col('users').findOne({ id: c.user_id });
if (ownerU && reg(ownerU)) {
    await col('users').updateOne({ id:c.user_id },{ $inc:{ muse_coins:2 } });
    await recordCoinTransaction(c.user_id, 2, 'channel_like', 'Like reward: channel post', { post_id: post.id, liker_id: userId });
} liked=true; } const upd=await col('channel_posts').findOne({ id:post.id }); res.json({ success:true, liked, likes_count:upd?upd.likes_count:post.likes_count }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.delete('/api/channels/posts/:postId', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const post=await col('channel_posts').findOne({ id:req.params.postId }); if(!post) return res.json({ success:false, error:'Post not found' }); const c=await col('channels').findOne({ id:post.channel_id }); if(!c) return res.json({ success:false, error:'Channel not found' }); if(c.user_id!==userId) return res.json({ success:false, error:'Only the uploader can delete this post' }); await col('channel_posts').deleteOne({ id:post.id }); await col('channel_likes').deleteMany({ channel_post_id:post.id }); await col('channel_views').deleteMany({ channel_post_id:post.id }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/channels/posts/:postId/report', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, reason }=req.body; const post=await col('channel_posts').findOne({ id:req.params.postId }); if(!post) return res.json({ success:false, error:'Post not found' }); const c=await col('channels').findOne({ id:post.channel_id }); if(!c) return res.json({ success:false, error:'Channel not found' }); const reporter=await col('users').findOne({ id:userId }); const owner=await col('users').findOne({ id:c.user_id }); if(await col('disputes').findOne({ channel_post_id:post.id, reporter_id:userId, status:'open' })) return res.json({ success:true, message:'Already reported' }); await col('disputes').insertOne({ id:uuidv4(), type:'channel_post', channel_post_id:post.id, channel_id:c.id, reporter_id:userId, reporter:reporter?reporter.tag_name:'unknown', reported_user_id:c.user_id, reported_user:owner?owner.tag_name:'unknown', reason:reason||'Offensive channel post', status:'open', created_at:new Date().toISOString() }); res.json({ success:true, message:'Channel post reported' }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== SHOPS =====
app.get('/api/shops', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const uid=req.query.userId||''; const q=(req.query.q||'').trim().toLowerCase(); const category=(req.query.category||'').trim();
        const shops=await col('shops').find({}).sort({ created_at:-1 }).toArray();
        const out=[];
        for(const s of shops){
            const o=await col('users').findOne({ id:s.user_id });
            const ownerTag=o?o.tag_name:'unknown';
            if(category && (s.category||'General')!==category) continue;
            if(q){ const hay=((s.name||'')+' '+(s.bio||'')+' '+(s.category||'')+' '+ownerTag).toLowerCase(); if(!hay.includes(q)) continue; }
            const pc=await col('products').countDocuments({ shop_id:s.id });
            out.push({ id:s.id, user_id:s.user_id, owner_tag:ownerTag, owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o), name:s.name, bio:s.bio||'', category:s.category||'General', contact_email:s.contact_email||'', contact_phone:s.contact_phone||'', contact_address:s.contact_address||'', avatar:s.avatar||'', product_count:pc, is_owner:s.user_id===uid });
        }
        res.json({ success:true, shops:out });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/shops/mine/:userId', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        if (!req.authUserId || req.params.userId !== req.authUserId) return res.json({ success:false, error:'Please sign in to continue' });
        const uid=req.params.userId; const q=(req.query.q||'').trim().toLowerCase(); const category=(req.query.category||'').trim();
        const shops=await col('shops').find({ user_id:uid }).sort({ created_at:-1 }).toArray();
        const out=[];
        for(const s of shops){
            const o=await col('users').findOne({ id:s.user_id });
            if(category && (s.category||'General')!==category) continue;
            if(q){ const hay=((s.name||'')+' '+(s.bio||'')+' '+(s.category||'')).toLowerCase(); if(!hay.includes(q)) continue; }
            const pc=await col('products').countDocuments({ shop_id:s.id });
            out.push({ id:s.id, user_id:s.user_id, owner_tag:o?o.tag_name:'unknown', owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o), name:s.name, bio:s.bio||'', category:s.category||'General', contact_email:s.contact_email||'', contact_phone:s.contact_phone||'', contact_address:s.contact_address||'', avatar:s.avatar||'', product_count:pc, is_owner:true });
        }
        res.json({ success:true, shops:out });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/shops', withUpload(upload.single('avatar')), async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { userId, name, bio, category, contact_email, contact_phone, contact_address }=req.body;
        if(!userId||!name||!name.trim()) return res.json({ success:false, error:'Shop name required' });
        let avatar=''; if(req.file){ const r=await uploadToCloudinary(req.file.buffer,'muse-social/shops'); avatar=r.secure_url; }
        const shop={ id:uuidv4(), user_id:userId, name:name.trim(), bio:bio||'', category:category||'General', contact_email:contact_email||'', contact_phone:contact_phone||'', contact_address:contact_address||'', avatar, created_at:new Date().toISOString() };
        await col('shops').insertOne(shop);
        res.json({ success:true, shop });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.put('/api/shops/:id', withUpload(upload.single('avatar')), async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const s=await col('shops').findOne({ id:req.params.id });
        if(!s) return res.json({ success:false, error:'Shop not found' });
        const { userId, name, bio, category, contact_email, contact_phone, contact_address }=req.body;
        if(s.user_id!==userId) return res.json({ success:false, error:'Only the owner can edit' });
        const update={};
        if(name&&name.trim()) update.name=name.trim();
        if(bio!==undefined) update.bio=bio;
        if(category) update.category=category;
        if(contact_email!==undefined) update.contact_email=contact_email;
        if(contact_phone!==undefined) update.contact_phone=contact_phone;
        if(contact_address!==undefined) update.contact_address=contact_address;
        if(req.file){ const r=await uploadToCloudinary(req.file.buffer,'muse-social/shops'); update.avatar=r.secure_url; }
        await col('shops').updateOne({ id:s.id },{ $set:update });
        res.json({ success:true });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/shops/:id', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const uid=req.query.userId||''; const q=(req.query.q||'').trim().toLowerCase();
        const category=(req.query.category||'').trim(); const country=(req.query.country||'').trim(); const city=(req.query.city||'').trim();
        const s=await col('shops').findOne({ id:req.params.id });
        if(!s) return res.json({ success:false, error:'Shop not found' });
        const o=await col('users').findOne({ id:s.user_id });
        let products=await col('products').find({ shop_id:s.id }).sort({ created_at:-1 }).toArray();
        products=products.filter(function(p){
            if(category && (p.category||'General')!==category) return false;
            if(country && (p.country||'').toLowerCase()!==country.toLowerCase()) return false;
            if(city && !(p.city||'').toLowerCase().includes(city.toLowerCase())) return false;
            if(q){ const hay=((p.title||'')+' '+(p.description||'')+' '+(p.category||'')+' '+(p.city||'')+' '+(p.country||'')).toLowerCase(); if(!hay.includes(q)) return false; }
            return true;
        });
        for(const p of products){ p.images=(p.images&&p.images.length)?p.images:(p.image?[p.image]:[]); p.image=p.images[0]||''; }
        res.json({ success:true, shop:{ id:s.id, user_id:s.user_id, owner_tag:o?o.tag_name:'unknown', owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o), name:s.name, bio:s.bio||'', category:s.category||'General', contact_email:s.contact_email||'', contact_phone:s.contact_phone||'', contact_address:s.contact_address||'', avatar:s.avatar||'', product_count:products.length, is_owner:s.user_id===uid }, products });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.post('/api/shops/:id/products', withUpload(upload.array('images', 6)), async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { userId, title, description, price, condition, category, country, city }=req.body;
        const s=await col('shops').findOne({ id:req.params.id });
        if(!s) return res.json({ success:false, error:'Shop not found' });
        if(s.user_id!==userId) return res.json({ success:false, error:'Only the shop owner can add products' });
        if(!title||!title.trim()) return res.json({ success:false, error:'Product title required' });
        if(!req.files || !req.files.length) return res.json({ success:false, error:'Product image required' });
        const urls=[]; for(const f of req.files){ const r=await uploadToCloudinary(f.buffer,'muse-social/products'); urls.push(r.secure_url); }
        const product={ id:uuidv4(), shop_id:s.id, user_id:s.user_id, title:title.trim(), description:description||'', price:price||'', condition:condition||'new', category:category||'General', country:country||'', city:city||'', images:urls, image:urls[0], created_at:new Date().toISOString() };
        await col('products').insertOne(product);
        res.json({ success:true, product });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/products', async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const q=(req.query.q||'').trim().toLowerCase(); const category=(req.query.category||'').trim();
        const country=(req.query.country||'').trim(); const city=(req.query.city||'').trim(); const shopId=req.query.shopId||'';
        let query={}; if(shopId) query.shop_id=shopId;
        let products=await col('products').find(query).sort({ created_at:-1 }).limit(100).toArray();
        const out=[];
        for(const p of products){
            const s=await col('shops').findOne({ id:p.shop_id }); if(!s) continue;
            if(category && (p.category||'General')!==category) continue;
            if(country && (p.country||'').toLowerCase()!==country.toLowerCase()) continue;
            if(city && !(p.city||'').toLowerCase().includes(city.toLowerCase())) continue;
            if(q){ const hay=((p.title||'')+' '+(p.description||'')+' '+(p.category||'')+' '+(p.city||'')+' '+(p.country||'')+' '+(s.name||'')).toLowerCase(); if(!hay.includes(q)) continue; }
            const o=await col('users').findOne({ id:s.user_id });
            p.images=(p.images&&p.images.length)?p.images:(p.image?[p.image]:[]); p.image=p.images[0]||'';
            p.shop_name=s.name; p.shop_avatar=s.avatar||''; p.shop_owner_tag=o?o.tag_name:'unknown'; p.shop_owner_id=s.user_id; p.shop_owner_is_registered=reg(o);
            p.contact_email=s.contact_email||''; p.contact_phone=s.contact_phone||''; p.contact_address=s.contact_address||'';
            out.push(p);
        }
        res.json({ success:true, products:out });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== GROUPS =====
app.get('/api/groups', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const uid = req.query.userId || '';
        const q = (req.query.q || '').trim().toLowerCase();
        const location = (req.query.location || '').trim().toLowerCase();
        const groups = await col('groups').find({}).sort({ created_at: -1 }).toArray();
        const out = [];
        for (const g of groups) {
            if (q && !((g.name || '') + ' ' + (g.description || '') + ' ' + (g.location || '')).toLowerCase().includes(q)) continue;
            if (location && !(g.location || '').toLowerCase().includes(location)) continue;
            const cr = await col('users').findOne({ id: g.creator_id });
            const ms = g.members || [];
            const rq = g.join_requests || [];
            out.push({
                id: g.id, creator_id: g.creator_id, creator_name: cr ? cr.tag_name : 'unknown',
                creator_is_registered: reg(cr), name: g.name, description: g.description || '',
                location: g.location || '', privacy: g.privacy || 'public', image: g.image || '',
                member_count: ms.length, is_member: ms.indexOf(uid) !== -1,
                is_creator: g.creator_id === uid, is_pending: !!rq.find(r => r.user_id === uid),
                pending_count: rq.length, join_requests: g.creator_id === uid ? rq : []
            });
        }
        res.json({ success: true, groups: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.get('/api/groups/:groupId/members', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const g=await col('groups').findOne({ id:req.params.groupId }); if(!g) return res.json({ success:false, error:'Group not found' }); const members=[]; for(const uid of (g.members||[])){ const u=await col('users').findOne({ id:uid }); if(u) members.push({ id:u.id, tag_name:u.tag_name, avatar:u.avatar||'', country_flag:u.country_flag||'', is_registered:reg(u) }); } res.json({ success:true, members }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/groups', withUpload(upload.single('image')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, name, description, privacy, location } = req.body;
        if (!userId || !name || !name.trim()) return res.json({ success: false, error: 'Group name required' });
        let image = '';
        if (req.file) { const r = await uploadToCloudinary(req.file.buffer, 'muse-social/groups'); image = r.secure_url; }
        const group = {
            id: uuidv4(), creator_id: userId, name: name.trim(), description: description || '',
            location: location || '', privacy: privacy === 'private' ? 'private' : 'public',
            image, members: [userId], join_requests: [], created_at: new Date().toISOString()
        };
        await col('groups').insertOne(group);
        res.json({ success: true, group });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/groups/:groupId/join', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const g=await col('groups').findOne({ id:req.params.groupId }); if(!g) return res.json({ success:false, error:'Group not found' }); if((g.members||[]).indexOf(userId)!==-1) return res.json({ success:true, status:'joined' }); if((g.privacy||'public')==='public'){ await col('groups').updateOne({ id:g.id },{ $addToSet:{ members:userId } }); return res.json({ success:true, status:'joined' }); } const rq=g.join_requests||[]; if(rq.find(r=>r.user_id===userId)) return res.json({ success:true, status:'pending' }); const u=await col('users').findOne({ id:userId }); await col('groups').updateOne({ id:g.id },{ $push:{ join_requests:{ user_id:userId, tag_name:u?u.tag_name:'unknown', created_at:new Date().toISOString() } } }); res.json({ success:true, status:'pending' }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/groups/:groupId/requests/:requesterId/respond', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { creatorId, action }=req.body; const g=await col('groups').findOne({ id:req.params.groupId }); if(!g) return res.json({ success:false, error:'Group not found' }); if(g.creator_id!==creatorId) return res.json({ success:false, error:'Only the creator can respond' }); const rid=req.params.requesterId; if(action==='accept') await col('groups').updateOne({ id:g.id },{ $addToSet:{ members:rid }, $pull:{ join_requests:{ user_id:rid } } }); else await col('groups').updateOne({ id:g.id },{ $pull:{ join_requests:{ user_id:rid } } }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/groups/:groupId/messages', withUpload(upload.fields([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }])), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, text, gif_url, sticker, watermark } = req.body;
        const g = await col('groups').findOne({ id: req.params.groupId });
        if (!g) return res.json({ success: false, error: 'Group not found' });
        if ((g.members || []).indexOf(userId) === -1) return res.json({ success: false, error: 'Join the group to post messages' });
        let media = '', mediaType = '';
        if (req.files) {
            if (req.files.image && req.files.image.length) { const r = await uploadToCloudinary(req.files.image[0].buffer, 'muse-social/group-messages'); media = r.secure_url; mediaType = 'image'; }
            if (req.files.video && req.files.video.length) { const r = await uploadToCloudinary(req.files.video[0].buffer, 'muse-social/group-messages'); media = r.secure_url; mediaType = 'video'; }
        }
        if (!media && gif_url && String(gif_url).trim()) { media = String(gif_url).trim(); mediaType = 'gif'; }
        else if (!media && sticker && String(sticker).trim()) { media = String(sticker).trim(); mediaType = 'sticker'; }
        if (!text && !media) return res.json({ success: false, error: 'Message required' });
        const msg = {
            id: uuidv4(), group_id: g.id, sender_id: userId, text: text || '',
            media, media_type: mediaType, watermark: parseWatermark(watermark),
            created_at: new Date().toISOString()
        };
        await col('group_messages').insertOne(msg);
        res.json({ success: true, message: msg });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/groups/:groupId/messages', withUpload(upload.fields([{ name:'image', maxCount:1 },{ name:'video', maxCount:1 }])), async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, text }=req.body; const g=await col('groups').findOne({ id:req.params.groupId }); if(!g) return res.json({ success:false, error:'Group not found' }); if((g.members||[]).indexOf(userId)===-1) return res.json({ success:false, error:'Join the group to post messages' }); let media='', mediaType=''; if(req.files){ if(req.files.image&&req.files.image.length){ const r=await uploadToCloudinary(req.files.image[0].buffer,'muse-social/group-messages'); media=r.secure_url; mediaType='image'; } if(req.files.video&&req.files.video.length){ const r=await uploadToCloudinary(req.files.video[0].buffer,'muse-social/group-messages'); media=r.secure_url; mediaType='video'; } } if(!text&&!media) return res.json({ success:false, error:'Message required' }); const msg={ id:uuidv4(), group_id:g.id, sender_id:userId, text:text||'', media, media_type:mediaType, created_at:new Date().toISOString() }; await col('group_messages').insertOne(msg); res.json({ success:true, message:msg }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/groups/:groupId/leave', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; await col('groups').updateOne({ id:req.params.groupId },{ $pull:{ members:userId } }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.delete('/api/groups/:groupId', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const g=await col('groups').findOne({ id:req.params.groupId }); if(!g) return res.json({ success:false, error:'Group not found' }); if(g.creator_id!==userId) return res.json({ success:false, error:'Only the creator can delete the group' }); await col('groups').deleteOne({ id:g.id }); await col('group_messages').deleteMany({ group_id:g.id }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== POLLS =====
app.get('/api/polls', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        await cleanupExpiredPolls();
        const uid = req.query.userId || '';
        const q = (req.query.q || '').trim().toLowerCase();
        let fids = [];
        if (uid) {
            const fs = await col('friends').find({ $or: [{ user_id: uid }, { friend_id: uid }], status: 'accepted' }).toArray();
            fids = fs.map(f => f.user_id === uid ? f.friend_id : f.user_id);
        }
        const polls = await col('polls').find({}).sort({ created_at: -1 }).limit(50).toArray();
        const now = Date.now();
        const out = [];
        for (const p of polls) {
            if (p.expires_at && new Date(p.expires_at).getTime() <= now) continue;
            const vis = p.visibility || 'public';
            if (vis === 'friends' && uid && p.user_id !== uid && fids.indexOf(p.user_id) === -1) continue;
            if (vis === 'friends' && !uid) continue;
            if (q && !((p.question || '') + ' ' + (p.options || []).join(' ')).toLowerCase().includes(q)) continue;
            const u = await col('users').findOne({ id: p.user_id });
            const votes = await col('poll_votes').find({ poll_id: p.id }).toArray();
            const counts = {};
            votes.forEach(v => { counts[v.option_index] = (counts[v.option_index] || 0) + 1; });
            const my = uid ? await col('poll_votes').findOne({ user_id: uid, poll_id: p.id }) : null;
            out.push({
                id: p.id, user_id: p.user_id, question: p.question, options: p.options || [],
                image: p.image || '', visibility: vis, expires_at: p.expires_at || '',
                tag_name: u ? u.tag_name : 'unknown', created_at: p.created_at,
                votes: Object.entries(counts).map(e => ({ option_index: parseInt(e[0]), count: e[1] })),
                voted: !!my, myVote: my ? my.option_index : null
            });
        }
        res.json({ success: true, polls: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/polls', withUpload(upload.single('image')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, question, visibility, expiresAt, expires_at } = req.body;
        const options = parseOptionsField(req.body.options).filter(x => x && String(x).trim());
        if (!userId || !question || !question.trim()) return res.json({ success: false, error: 'Question required' });
        if (options.length < 2) return res.json({ success: false, error: 'At least 2 options required' });
        if (options.length > 8) return res.json({ success: false, error: 'Max 8 options' });
        const exp = parseExpiry(expiresAt || expires_at);
        if (!exp) return res.json({ success: false, error: 'Expiration date is required' });
        if (new Date(exp).getTime() <= Date.now()) return res.json({ success: false, error: 'Expiration date must be in the future' });
        let image = '';
        if (req.file) { const r = await uploadToCloudinary(req.file.buffer, 'muse-social/polls'); image = r.secure_url; }
        const poll = {
            id: uuidv4(), user_id: userId, question: question.trim(),
            options: options.map(s => String(s).trim()), image,
            visibility: visibility === 'friends' ? 'friends' : 'public',
            expires_at: exp, created_at: new Date().toISOString()
        };
        await col('polls').insertOne(poll);
        res.json({ success: true, poll });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/polls/vote', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, pollId, optionIndex } = req.body;
        const p = await col('polls').findOne({ id: pollId });
        if (!p) return res.json({ success: false, error: 'Poll not found' });
        if (p.expires_at && new Date(p.expires_at).getTime() <= Date.now()) return res.json({ success: false, error: 'This poll has expired' });
        if (await col('poll_votes').findOne({ user_id: userId, poll_id: pollId })) return res.json({ success: false, error: 'Already voted' });
        await col('poll_votes').insertOne({ id: uuidv4(), user_id: userId, poll_id: pollId, option_index: optionIndex, created_at: new Date().toISOString() });
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.delete('/api/polls/:pollId', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const p=await col('polls').findOne({ id:req.params.pollId }); if(!p) return res.json({ success:false, error:'Poll not found' }); if(p.user_id!==userId) return res.json({ success:false, error:'Only the creator can delete this poll' }); await col('polls').deleteOne({ id:p.id }); await col('poll_votes').deleteMany({ poll_id:p.id }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/polls/report', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId, pollId, reason }=req.body; const p=await col('polls').findOne({ id:pollId }); if(!p) return res.json({ success:false, error:'Poll not found' }); const rep=await col('users').findOne({ id:userId }); const reported=await col('users').findOne({ id:p.user_id }); if(await col('disputes').findOne({ poll_id:pollId, reporter_id:userId, status:'open' })) return res.json({ success:true, message:'Already reported' }); await col('disputes').insertOne({ id:uuidv4(), type:'poll', poll_id:pollId, reporter_id:userId, reporter:rep?rep.tag_name:'unknown', reported_user_id:p.user_id, reported_user:reported?reported.tag_name:'unknown', reason:reason||'No reason', status:'open', created_at:new Date().toISOString() }); res.json({ success:true, message:'Poll reported' }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== EVENTS =====
app.get('/api/events', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        await cleanupExpiredEvents();
        const uid = req.query.userId || '';
        const q = (req.query.q || '').trim().toLowerCase();
        const location = (req.query.location || '').trim().toLowerCase();
        let fids = [];
        if (uid) {
            const fs = await col('friends').find({ $or: [{ user_id: uid }, { friend_id: uid }], status: 'accepted' }).toArray();
            fids = fs.map(f => f.user_id === uid ? f.friend_id : f.user_id);
        }
        const events = await col('events').find({}).sort({ event_date: 1 }).toArray();
        const now = Date.now();
        const out = [];
        for (const e of events) {
            if (e.expires_at && new Date(e.expires_at).getTime() <= now) continue;
            if (!e.expires_at && new Date(e.event_date || 0).getTime() + 86400000 <= now) continue;
            const vis = e.visibility || 'public';
            if (vis === 'friends' && e.user_id !== uid && fids.indexOf(e.user_id) === -1) continue;
            if (q && !((e.title || '') + ' ' + (e.description || '') + ' ' + (e.location || '')).toLowerCase().includes(q)) continue;
            if (location && !(e.location || '').toLowerCase().includes(location)) continue;
            const u = await col('users').findOne({ id: e.user_id });
            const aids = e.attendees || [];
            const details = [];
            for (const aid of aids) {
                const au = await col('users').findOne({ id: aid });
                if (au) details.push({ id: au.id, tag_name: au.tag_name, avatar: au.avatar || '', country_flag: au.country_flag || '', is_registered: reg(au) });
            }
            out.push({
                id: e.id, user_id: e.user_id, tag_name: u ? u.tag_name : 'unknown',
                creator_avatar: u ? u.avatar || '' : '', creator_is_registered: reg(u),
                title: e.title, description: e.description || '', image: e.image || '',
                event_date: e.event_date, expires_at: e.expires_at || '',
                location: e.location || '', visibility: vis, attendees: aids,
                attendee_count: aids.length, attendee_details: details, created_at: e.created_at
            });
        }
        res.json({ success: true, events: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/events', withUpload(upload.single('image')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, title, description, eventDate, expiresAt, expires_at, location, visibility } = req.body;
        if (!userId || !title || !title.trim()) return res.json({ success: false, error: 'Title required' });
        const exp = parseExpiry(expiresAt || expires_at);
        if (!exp) return res.json({ success: false, error: 'Expiration date is required' });
        if (new Date(exp).getTime() <= Date.now()) return res.json({ success: false, error: 'Expiration date must be in the future' });
        if (eventDate && new Date(exp).getTime() <= new Date(eventDate).getTime()) return res.json({ success: false, error: 'Expiration date must be after event date' });
        let image = '';
        if (req.file) { const r = await uploadToCloudinary(req.file.buffer, 'muse-social/events'); image = r.secure_url; }
        const event = {
            id: uuidv4(), user_id: userId, title: title.trim(), description: description || '',
            image, event_date: eventDate || new Date().toISOString(), expires_at: exp,
            location: location || '', visibility: visibility === 'friends' ? 'friends' : 'public',
            attendees: [userId], created_at: new Date().toISOString()
        };
        await col('events').insertOne(event);
        res.json({ success: true, event });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
app.post('/api/events/:eventId/rsvp', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const e=await col('events').findOne({ id:req.params.eventId }); if(!e) return res.json({ success:false, error:'Event not found' }); const a=e.attendees||[]; const i=a.indexOf(userId); if(i>-1){ a.splice(i,1); await col('events').updateOne({ id:e.id },{ $set:{ attendees:a } }); res.json({ success:true, going:false }); } else { a.push(userId); await col('events').updateOne({ id:e.id },{ $set:{ attendees:a } }); res.json({ success:true, going:true }); } } catch(err){ res.json({ success:false, error:err.message }); }
});
app.delete('/api/events/:eventId', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; const e=await col('events').findOne({ id:req.params.eventId }); if(!e) return res.json({ success:false, error:'Event not found' }); if(e.user_id!==userId) return res.json({ success:false, error:'Not your event' }); await col('events').deleteOne({ id:e.id }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== ADMIN =====
const ADMIN_KEY = process.env.ADMIN_KEY;
function checkAdmin(req, res, next) {
    if (!ADMIN_KEY) return res.json({ success: false, error: 'Admin key not configured on server' });
    if (req.headers['x-admin-key'] !== ADMIN_KEY) return res.json({ success: false, error: 'Unauthorized' });
    next();
}

app.get('/api/admin/users', checkAdmin, async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const users = await col('users').find({}).toArray();
        users.forEach(function(u){
            if (u.dob) { var a = calcAge(u.dob); if (a !== null) u.age = a; }
        });
        res.json({ success:true, users: users });
    } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/admin/posts', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); res.json({ success:true, posts: await col('posts').find({}).sort({ created_at:-1 }).limit(100).toArray() }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.post('/api/admin/user/:userId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { action, password }=req.body; if(action==='block') await col('users').updateOne({ id:req.params.userId },{ $set:{ blocked:true } }); else if(action==='unblock') await col('users').updateOne({ id:req.params.userId },{ $set:{ blocked:false } }); else if(action==='reset_password') await col('users').updateOne({ id:req.params.userId },{ $set:{ password_hash:bcrypt.hashSync(password,10), is_registered:true } }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.delete('/api/admin/user/:userId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const uid=req.params.userId; await col('posts').deleteMany({ user_id:uid }); await col('likes').deleteMany({ user_id:uid }); await col('comments').deleteMany({ user_id:uid }); await col('friends').deleteMany({ $or:[{ user_id:uid },{ friend_id:uid }] }); await col('messages').deleteMany({ $or:[{ sender_id:uid },{ receiver_id:uid }] }); await col('notifications').deleteMany({ user_id:uid }); await col('users').deleteOne({ id:uid }); await col('sessions').deleteMany({ user_id:uid }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.delete('/api/admin/posts/:postId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); await col('posts').deleteOne({ id:req.params.postId }); await col('likes').deleteMany({ post_id:req.params.postId }); await col('comments').deleteMany({ post_id:req.params.postId }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.get('/api/admin/disputes', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); res.json({ success:true, disputes: await col('disputes').find({}).sort({ created_at:-1 }).limit(100).toArray() }); } catch(err){ res.json({ success:false, error:err.message }); } });

app.post('/api/admin/disputes/:disputeId', checkAdmin, async (req, res) => {
    try {
        if(!db) return res.json({ success:false, error:'Database not connected' });
        const { action }=req.body; const d=await col('disputes').findOne({ id:req.params.disputeId }); if(!d) return res.json({ success:false, error:'Dispute not found' });
        if(action==='delete_post' && d.post_id){ await col('posts').deleteOne({ id:d.post_id }); await col('likes').deleteMany({ post_id:d.post_id }); await col('comments').deleteMany({ post_id:d.post_id }); await col('bookmarks').deleteMany({ post_id:d.post_id }); }
        if(action==='delete_poll' && d.poll_id){ await col('polls').deleteOne({ id:d.poll_id }); await col('poll_votes').deleteMany({ poll_id:d.poll_id }); }
        if(action==='delete_channel_post' && d.channel_post_id){ await col('channel_posts').deleteOne({ id:d.channel_post_id }); await col('channel_likes').deleteMany({ channel_post_id:d.channel_post_id }); await col('channel_views').deleteMany({ channel_post_id:d.channel_post_id }); }
        if(action==='block' && d.reported_user_id){ await col('users').updateOne({ id:d.reported_user_id },{ $set:{ blocked:true } }); }
        await col('disputes').updateOne({ id:d.id },{ $set:{ status:action==='dismiss'?'dismissed':'resolved', resolution:action, resolved_at:new Date().toISOString() } });
        res.json({ success:true });
    } catch(err){ res.json({ success:false, error:err.message }); }
});

app.get('/api/admin/password-resets', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); res.json({ success:true, requests: await col('password_reset_requests').find({}).sort({ created_at:-1 }).limit(100).toArray() }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.post('/api/admin/password-resets/:requestId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { action, newPassword }=req.body; const r=await col('password_reset_requests').findOne({ id:req.params.requestId }); if(!r) return res.json({ success:false, error:'Request not found' }); if(action==='dismiss'){ await col('password_reset_requests').updateOne({ id:r.id },{ $set:{ status:'dismissed', resolved_at:new Date().toISOString() } }); return res.json({ success:true }); } if(action==='resolve'){ let pass=newPassword; if(!pass||pass.length<4) pass='Muse'+Math.floor(1000+Math.random()*9000); await col('users').updateOne({ id:r.user_id },{ $set:{ password_hash:bcrypt.hashSync(pass,10), is_registered:true } }); await col('password_reset_requests').updateOne({ id:r.id },{ $set:{ status:'resolved', resolved_at:new Date().toISOString(), temp_password:pass } }); return res.json({ success:true, temp_password:pass }); } res.json({ success:false, error:'Invalid action' }); } catch(err){ res.json({ success:false, error:err.message }); } });

app.get('/api/admin/groups', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const gs=await col('groups').find({}).sort({ created_at:-1 }).limit(100).toArray(); const out=[]; for(const g of gs){ const cr=await col('users').findOne({ id:g.creator_id }); out.push({ id:g.id, name:g.name, description:g.description||'', privacy:g.privacy||'public', image:g.image||'', creator_name:cr?cr.tag_name:'unknown', member_count:(g.members||[]).length, request_count:(g.join_requests||[]).length, created_at:g.created_at }); } res.json({ success:true, groups:out }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.get('/api/admin/groups/:groupId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const g=await col('groups').findOne({ id:req.params.groupId }); if(!g) return res.json({ success:false, error:'Group not found' }); const members=[]; for(const uid of (g.members||[])){ const u=await col('users').findOne({ id:uid }); if(u) members.push({ id:u.id, tag_name:u.tag_name, avatar:u.avatar||'' }); } const msgs=await col('group_messages').find({ group_id:g.id }).sort({ created_at:-1 }).limit(30).toArray(); for(const m of msgs){ const u=await col('users').findOne({ id:m.sender_id }); m.sender_name=u?u.tag_name:'unknown'; } const cr=await col('users').findOne({ id:g.creator_id }); res.json({ success:true, group:{ id:g.id, name:g.name, description:g.description||'', privacy:g.privacy||'public', image:g.image||'', creator_name:cr?cr.tag_name:'unknown', join_requests:g.join_requests||[] }, members, messages:msgs.reverse() }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.delete('/api/admin/groups/:groupId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); await col('groups').deleteOne({ id:req.params.groupId }); await col('group_messages').deleteMany({ group_id:req.params.groupId }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); } });

app.get('/api/admin/events', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const es=await col('events').find({}).sort({ event_date:1 }).limit(100).toArray(); const out=[]; for(const e of es){ const u=await col('users').findOne({ id:e.user_id }); out.push({ id:e.id, title:e.title, description:e.description||'', image:e.image||'', event_date:e.event_date, location:e.location||'', visibility:e.visibility||'public', creator_name:u?u.tag_name:'unknown', attendee_count:(e.attendees||[]).length, created_at:e.created_at }); } res.json({ success:true, events:out }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.delete('/api/admin/events/:eventId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); await col('events').deleteOne({ id:req.params.eventId }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); } });

app.get('/api/admin/polls', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); const ps=await col('polls').find({}).sort({ created_at:-1 }).limit(100).toArray(); const out=[]; for(const p of ps){ const u=await col('users').findOne({ id:p.user_id }); const total=await col('poll_votes').countDocuments({ poll_id:p.id }); out.push({ id:p.id, question:p.question, options:p.options||[], image:p.image||'', visibility:p.visibility||'public', creator_name:u?u.tag_name:'unknown', total_votes:total, created_at:p.created_at }); } res.json({ success:true, polls:out }); } catch(err){ res.json({ success:false, error:err.message }); } });
app.delete('/api/admin/polls/:pollId', checkAdmin, async (req, res) => { try { if(!db) return res.json({ success:false, error:'Database not connected' }); await col('polls').deleteOne({ id:req.params.pollId }); await col('poll_votes').deleteMany({ poll_id:req.params.pollId }); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); } });

app.get('/api/admin/shops', checkAdmin, async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const shops=await col('shops').find({}).sort({ created_at:-1 }).limit(100).toArray(); const out=[]; for(const s of shops){ const o=await col('users').findOne({ id:s.user_id }); const pc=await col('products').countDocuments({ shop_id:s.id }); out.push({ id:s.id, name:s.name, bio:s.bio||'', category:s.category||'General', contact_email:s.contact_email||'', contact_phone:s.contact_phone||'', contact_address:s.contact_address||'', avatar:s.avatar||'', owner_id:s.user_id, owner_tag:o?o.tag_name:'unknown', owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o), product_count:pc, created_at:s.created_at }); } res.json({ success:true, shops:out }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/admin/shops/:id', checkAdmin, async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const s=await col('shops').findOne({ id:req.params.id }); if(!s) return res.json({ success:false, error:'Shop not found' }); const o=await col('users').findOne({ id:s.user_id }); const products=await col('products').find({ shop_id:s.id }).sort({ created_at:-1 }).toArray(); for(const p of products){ p.images=(p.images&&p.images.length)?p.images:(p.image?[p.image]:[]); p.image=p.images[0]||''; } res.json({ success:true, shop:{ id:s.id, name:s.name, bio:s.bio||'', category:s.category||'General', contact_email:s.contact_email||'', contact_phone:s.contact_phone||'', contact_address:s.contact_address||'', avatar:s.avatar||'', owner_id:s.user_id, owner_tag:o?o.tag_name:'unknown', owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o) }, products }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/admin/channels', checkAdmin, async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const chs=await col('channels').find({}).sort({ created_at:-1 }).limit(100).toArray(); const out=[]; for(const c of chs){ const o=await col('users').findOne({ id:c.user_id }); const pc=await col('channel_posts').countDocuments({ channel_id:c.id }); const sc=await col('channel_subscriptions').countDocuments({ channel_id:c.id }); out.push({ id:c.id, name:c.name, bio:c.bio||'', category:c.category||'General', avatar:c.avatar||'', owner_id:c.user_id, owner_tag:o?o.tag_name:'unknown', owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o), post_count:pc, subscriber_count:sc, created_at:c.created_at }); } res.json({ success:true, channels:out }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.get('/api/admin/channels/:id', checkAdmin, async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const c=await col('channels').findOne({ id:req.params.id }); if(!c) return res.json({ success:false, error:'Channel not found' }); const o=await col('users').findOne({ id:c.user_id }); const posts=await col('channel_posts').find({ channel_id:c.id }).sort({ created_at:-1 }).limit(50).toArray(); const sc=await col('channel_subscriptions').countDocuments({ channel_id:c.id }); res.json({ success:true, channel:{ id:c.id, name:c.name, bio:c.bio||'', category:c.category||'General', avatar:c.avatar||'', owner_id:c.user_id, owner_tag:o?o.tag_name:'unknown', owner_avatar:o?o.avatar||'':'', owner_is_registered:reg(o), subscriber_count:sc }, posts }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.delete('/api/admin/shops/:id', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success:false, error:'Database not connected' });
        await col('shops').deleteOne({ id: req.params.id });
        await col('products').deleteMany({ shop_id: req.params.id });
        res.json({ success:true });
    } catch (err) { res.json({ success:false, error:err.message }); }
});

app.delete('/api/admin/channels/:id', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success:false, error:'Database not connected' });
        const posts = await col('channel_posts').find({ channel_id: req.params.id }).toArray();
        const postIds = posts.map(p => p.id);
        if (postIds.length) {
            await col('channel_likes').deleteMany({ channel_post_id: { $in: postIds } });
            await col('channel_views').deleteMany({ channel_post_id: { $in: postIds } });
        }
        await col('channel_posts').deleteMany({ channel_id: req.params.id });
        await col('channel_subscriptions').deleteMany({ channel_id: req.params.id });
        await col('channels').deleteOne({ id: req.params.id });
        res.json({ success:true });
    } catch (err) { res.json({ success:false, error:err.message }); }
});
// ===== MUSE TEAM ACCOUNT =====
const MUSE_TEAM_ID = 'muse_team';
const MUSE_TEAM_TAG = 'MuseSocial';

async function ensureMuseTeamUser() {
    if (!db) return;
    const existing = await col('users').findOne({ id: MUSE_TEAM_ID });
    if (existing) return;
    await col('users').insertOne({
        id: MUSE_TEAM_ID,
        tag_name: MUSE_TEAM_TAG,
        password_hash: '',
        email: '',
        phone: '',
        memorable_word: '',
        age: null,
        country: '',
        country_flag: '',
        bio: 'Official Muse Social team account',
        avatar: '',
        join_date: new Date().toISOString(),
        last_seen: new Date().toISOString(),
        muse_coins: 0,
        is_online: 1,
        is_live: 0,
        is_registered: true,
        is_muse_team: true
    });
    console.log('✅ Muse Team account created (id: ' + MUSE_TEAM_ID + ')');
}

// ===== COIN TRANSACTION HELPER =====
async function recordCoinTransaction(userId, amount, type, description, metadata) {
    if (!db || !userId || !amount) return;
    await col('wallet_transactions').insertOne({
        id: uuidv4(),
        user_id: userId,
        amount: amount,
        type: type,
        description: description || '',
        metadata: metadata || {},
        created_at: new Date().toISOString()
    });
}

// ===== REGISTRATION REQUIREMENT MIDDLEWARE =====
function requireRegistered(req, res, next) {
    if (!req.authUserId) return res.json({ success: false, error: 'Please sign in to continue' });
    if (!reg(req.authUser)) return res.json({ success: false, error: 'Please register your account to earn or send Muse Coins' });
    next();
}

// ===== MUSE ACCOUNTS (COIN MONITORING) =====
app.get('/api/muse-accounts/summary', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const users = await col('users').find({}).toArray();
        const registeredCount = users.filter(u => reg(u)).length;
        const totalCoins = users.reduce((s, u) => s + (u.muse_coins || 0), 0);
        const txs = await col('wallet_transactions').find({}).toArray();
        const totalEarned = txs.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
        const totalSpent = txs.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
        const byType = {};
        txs.forEach(t => {
            if (!byType[t.type]) byType[t.type] = { count: 0, total: 0 };
            byType[t.type].count++;
            byType[t.type].total += t.amount;
        });
        res.json({
            success: true,
            summary: {
                total_users: users.length,
                registered_users: registeredCount,
                unregistered_users: users.length - registeredCount,
                total_coins_in_circulation: totalCoins,
                total_earned: totalEarned,
                total_spent: totalSpent,
                transaction_count: txs.length,
                by_type: byType
            }
        });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/muse-accounts/leaderboard', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const w = req.query.window || 'all';
        const query = {};
        if (w === 'today') {
            const s = new Date(); s.setUTCHours(0,0,0,0);
            query.created_at = { $gte: s.toISOString() };
        } else if (w === 'week') {
            const ws = getWeekStartUTC(new Date());
            query.created_at = { $gte: ws.toISOString() };
        } else if (w === 'month') {
            const m = new Date(); m.setUTCDate(1); m.setUTCHours(0,0,0,0);
            query.created_at = { $gte: m.toISOString() };
        }
        const txs = await col('wallet_transactions').find(query).toArray();
        const map = {};
        txs.forEach(t => {
            if (!map[t.user_id]) map[t.user_id] = { user_id: t.user_id, earned: 0, spent: 0, tx_count: 0, by_type: {} };
            if (t.amount > 0) map[t.user_id].earned += t.amount;
            else map[t.user_id].spent += Math.abs(t.amount);
            map[t.user_id].tx_count++;
            if (!map[t.user_id].by_type[t.type]) map[t.user_id].by_type[t.type] = 0;
            map[t.user_id].by_type[t.type] += t.amount;
        });
        const ranked = Object.values(map).sort((a, b) => b.earned - a.earned).slice(0, 100);
        for (let i = 0; i < ranked.length; i++) {
            const e = ranked[i];
            const u = await col('users').findOne({ id: e.user_id });
            e.tag_name = u ? u.tag_name : 'unknown';
            e.avatar = u ? u.avatar || '' : '';
            e.country_flag = u ? u.country_flag || '' : '';
            e.email = u ? u.email || '' : '';
            e.phone = u ? u.phone || '' : '';
            e.age = u ? u.age || null : null;
            e.country = u ? u.country || '' : '';
            e.is_registered = reg(u);
            e.current_balance = u ? (u.muse_coins || 0) : 0;
            e.rank = i + 1;
        }
        res.json({ success: true, window: w, leaderboard: ranked });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/muse-accounts/user/:userId/transactions', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const u = await col('users').findOne({ id: req.params.userId });
        if (!u) return res.json({ success: false, error: 'User not found' });
        const txs = await col('wallet_transactions').find({ user_id: req.params.userId }).sort({ created_at: -1 }).limit(500).toArray();
        const earned = txs.filter(t => t.amount > 0).reduce((s, t) => s + t.amount, 0);
        const spent = txs.filter(t => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
        res.json({
            success: true,
            user: {
                id: u.id, tag_name: u.tag_name, avatar: u.avatar || '',
                country_flag: u.country_flag || '', country: u.country || '',
                email: u.email || '', phone: u.phone || '', age: u.age || null,
                bio: u.bio || '', join_date: u.join_date,
                is_registered: reg(u), current_balance: u.muse_coins || 0,
                total_earned_recorded: earned, total_spent_recorded: spent
            },
            transactions: txs
        });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/muse-accounts/transactions', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { type, userId, from, to, limit } = req.query;
        const query = {};
        if (type) query.type = type;
        if (userId) query.user_id = userId;
        if (from || to) {
            query.created_at = {};
            if (from) query.created_at.$gte = new Date(from).toISOString();
            if (to) query.created_at.$lte = new Date(to).toISOString();
        }
        const lim = Math.min(parseInt(limit) || 500, 2000);
        const txs = await col('wallet_transactions').find(query).sort({ created_at: -1 }).limit(lim).toArray();
        for (const t of txs) {
            const u = await col('users').findOne({ id: t.user_id });
            t.tag_name = u ? u.tag_name : 'unknown';
            t.country_flag = u ? u.country_flag || '' : '';
            t.is_registered = reg(u);
        }
        res.json({ success: true, transactions: txs, count: txs.length });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ===== MUSE TEAM ENDPOINTS =====
app.post('/api/muse-team/broadcast', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { text, media, media_type } = req.body;
        if (!text || !text.trim()) return res.json({ success: false, error: 'Message text required' });
        await ensureMuseTeamUser();
        const users = await col('users').find({ id: { $ne: MUSE_TEAM_ID } }).toArray();
        const sentAt = new Date().toISOString();
        let count = 0;
        for (const u of users) {
            await col('messages').insertOne({
                id: uuidv4(),
                sender_id: MUSE_TEAM_ID,
                receiver_id: u.id,
                text: text.trim(),
                media: media || '',
                media_type: media_type || '',
                is_read: false,
                is_broadcast: true,
                created_at: sentAt
            });
            count++;
        }
        res.json({ success: true, sent_to: count, sent_at: sentAt });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/muse-team/post', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { text, visibility } = req.body;
        if (!text || !text.trim()) return res.json({ success: false, error: 'Post text required' });
        await ensureMuseTeamUser();
        const post = {
            id: uuidv4(),
            user_id: MUSE_TEAM_ID,
            text: text.trim(),
            media: '',
            media_type: '',
            visibility: visibility || 'public',
            slideshow: false,
            views_count: 0,
            created_at: new Date().toISOString(),
            likes_count: 0,
            comments_count: 0,
            shares_count: 0,
            is_muse_team: true
        };
        await col('posts').insertOne(post);
        hottestCache.timestamp = 0;
        res.json({ success: true, post });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/muse-team/history', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const posts = await col('posts').find({ user_id: MUSE_TEAM_ID }).sort({ created_at: -1 }).limit(50).toArray();
        const broadcasts = await col('messages').find({ sender_id: MUSE_TEAM_ID, is_broadcast: true }).sort({ created_at: -1 }).limit(200).toArray();
        const seen = new Set();
        const uniqueBroadcasts = [];
        for (const b of broadcasts) {
            const key = b.text + '|' + b.created_at;
            if (!seen.has(key)) { seen.add(key); uniqueBroadcasts.push({ text: b.text, created_at: b.created_at, is_broadcast: true }); }
        }
        res.json({ success: true, posts, broadcasts: uniqueBroadcasts.slice(0, 50) });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/muse-team/status', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const t = await col('users').findOne({ id: MUSE_TEAM_ID });
        const posts = await col('posts').countDocuments({ user_id: MUSE_TEAM_ID });
        const broadcasts = await col('messages').countDocuments({ sender_id: MUSE_TEAM_ID, is_broadcast: true });
        res.json({ success: true, account: t, post_count: posts, broadcast_message_count: broadcasts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
// ===== MUSE SPONSORED ADS =====
function parseAdPlacements(v) {
    if (Array.isArray(v)) return v.map(function(s){ return String(s).toLowerCase().trim(); }).filter(Boolean);
    if (!v) return ['all'];
    try {
        var a = JSON.parse(v);
        if (Array.isArray(a)) return a.map(function(s){ return String(s).toLowerCase().trim(); }).filter(Boolean);
    } catch (e) {}
    return String(v).split(',').map(function(s){ return s.toLowerCase().trim(); }).filter(Boolean);
}

// Public: get active ads for a placement
app.get('/api/ads', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected', ads: [] });
        const rawPlacement = String(req.query.placement || '').toLowerCase().trim();
        const ads = await col('ads').find({ active: { $ne: false } }).sort({ priority: -1, created_at: -1 }).limit(50).toArray();
        const normalized = ads.map(function(a) {
            let ps = a.placements;
            if (typeof ps === 'string') {
                try { ps = JSON.parse(ps); } catch (e) { ps = ps.split(',').map(function(s){ return s.trim().toLowerCase(); }).filter(Boolean); }
            }
            if (!Array.isArray(ps) || !ps.length) ps = ['all'];
            a.placements = ps.map(function(s){ return String(s).toLowerCase().trim(); });
            return a;
        });
        let filtered;
        if (!rawPlacement || rawPlacement === 'all') {
            filtered = normalized;
        } else {
            filtered = normalized.filter(function(a) {
                return a.placements.indexOf('all') !== -1 || a.placements.indexOf(rawPlacement) !== -1;
            });
        }
        res.json({ success: true, ads: filtered.slice(0, 10), placement: rawPlacement || 'all', total_active: normalized.length });
    } catch (err) { res.json({ success: false, error: err.message, ads: [] }); }
});

// Public tracking
app.post('/api/ads/:id/impression', async (req, res) => {
    try {
        if (!db) return res.json({ success: false });
        await col('ads').updateOne({ id: req.params.id }, { $inc: { impressions: 1 } });
        res.json({ success: true });
    } catch (err) { res.json({ success: false }); }
});

app.post('/api/ads/:id/click', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const ad = await col('ads').findOneAndUpdate({ id: req.params.id }, { $inc: { clicks: 1 } }, { returnDocument: 'after' });
        if (!ad) return res.json({ success: false, error: 'Ad not found' });
        res.json({ success: true, link_url: ad.link_url || '' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// Admin: list ads
app.get('/api/admin/ads', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const ads = await col('ads').find({}).sort({ created_at: -1 }).toArray();
        res.json({ success: true, ads: ads });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// Admin: create ad (supports multipart upload OR JSON with image URL)
app.post('/api/admin/ads', checkAdmin, withUpload(upload.single('image')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { sponsor, title, description, link_url, cta_text, image, placements, active, priority } = req.body || {};
        if (!title || !String(title).trim()) return res.json({ success: false, error: 'Ad title is required' });
        let imageUrl = image || '';
        if (req.file) {
            const r = await uploadToCloudinary(req.file.buffer, 'muse-social/ads');
            imageUrl = r.secure_url;
        }
        const ps = parseAdPlacements(placements);
        const ad = {
            id: uuidv4(),
            sponsor: (sponsor || 'Muse Sponsor').trim(),
            title: String(title).trim(),
            description: description || '',
            image: imageUrl,
            link_url: link_url || '',
            cta_text: (cta_text || 'Learn More').trim(),
            placements: ps.length ? ps : ['all'],
            active: !(active === false || active === 'false' || active === 0 || active === '0'),
            priority: parseInt(priority) || 0,
            impressions: 0,
            clicks: 0,
            created_at: new Date().toISOString(),
            created_by: MUSE_TEAM_ID
        };
        await col('ads').insertOne(ad);
        res.json({ success: true, ad: ad });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// Admin: update / toggle / delete ad
app.post('/api/admin/ads/:id', checkAdmin, withUpload(upload.single('image')), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const ad = await col('ads').findOne({ id: req.params.id });
        if (!ad) return res.json({ success: false, error: 'Ad not found' });
        const body = req.body || {};
        const action = body.action;
        if (action === 'delete') {
            await col('ads').deleteOne({ id: ad.id });
            return res.json({ success: true });
        }
        if (action === 'toggle') {
            await col('ads').updateOne({ id: ad.id }, { $set: { active: !ad.active } });
            return res.json({ success: true });
        }
        const update = {};
        if (body.sponsor !== undefined) update.sponsor = body.sponsor;
        if (body.title !== undefined) update.title = body.title;
        if (body.description !== undefined) update.description = body.description;
        if (body.link_url !== undefined) update.link_url = body.link_url;
        if (body.cta_text !== undefined) update.cta_text = body.cta_text;
        if (body.placements !== undefined) update.placements = parseAdPlacements(body.placements);
        if (body.priority !== undefined) update.priority = parseInt(body.priority) || 0;
        if (body.active !== undefined) update.active = !(body.active === false || body.active === 'false' || body.active === 0 || body.active === '0');
        if (req.file) {
            const r = await uploadToCloudinary(req.file.buffer, 'muse-social/ads');
            update.image = r.secure_url;
        } else if (body.image !== undefined) {
            update.image = body.image;
        }
        await col('ads').updateOne({ id: ad.id }, { $set: update });
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
// ===== FORGOT PASSWORD / ACCOUNT =====
app.post('/api/forgot-password', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { email, phone, memorableWord, memorable_word, tagName }=req.body; const mw=memorableWord||memorable_word; if(!email||!phone||!mw) return res.json({ success:false, error:'Email, number and memorable word are required' }); const q={ email:{ $regex:'^'+escapeRegex(email.trim())+'$', $options:'i' }, phone:phone.trim(), memorable_word:{ $regex:'^'+escapeRegex(mw.trim())+'$', $options:'i' } }; if(tagName&&tagName.trim()) q.tag_name=tagName.trim(); const u=await col('users').findOne(q); if(!u) return res.json({ success:false, error:'Details do not match any account' }); await col('password_reset_requests').insertOne({ id:uuidv4(), user_id:u.id, tag_name:u.tag_name, email:u.email, phone:u.phone, status:'pending', created_at:new Date().toISOString() }); res.json({ success:true, message:'Reset request submitted. An admin will reset your password shortly.' }); } catch(err){ res.json({ success:false, error:err.message }); }
});
app.post('/api/account/delete', async (req, res) => {
    try { if(!db) return res.json({ success:false, error:'Database not connected' }); const { userId }=req.body; await col('posts').deleteMany({ user_id:userId }); await col('likes').deleteMany({ user_id:userId }); await col('comments').deleteMany({ user_id:userId }); await col('friends').deleteMany({ $or:[{ user_id:userId },{ friend_id:userId }] }); await col('messages').deleteMany({ $or:[{ sender_id:userId },{ receiver_id:userId }] }); await col('notifications').deleteMany({ user_id:userId }); await col('bookmarks').deleteMany({ user_id:userId }); await col('users').deleteOne({ id:userId }); await col('sessions').deleteMany({ user_id:userId }); clearSessionCookie(res); res.json({ success:true }); } catch(err){ res.json({ success:false, error:err.message }); }
});

// ===== CONTACT MUSE ADMIN =====
app.post('/api/contact-muse', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { name, email, message, tagName } = req.body || {};
        if (!email || !message) return res.json({ success: false, error: 'Email and message are required' });
        if (!/^\S+@\S+\.\S+$/.test(String(email).trim())) return res.json({ success: false, error: 'Please enter a valid email address' });
        if (String(message).trim().length < 5) return res.json({ success: false, error: 'Message is too short' });
        if (String(message).length > 5000) return res.json({ success: false, error: 'Message is too long (max 5000 chars)' });
        await col('contact_messages').insertOne({
            id: uuidv4(),
            name: (name || '').trim(),
            email: String(email).trim(),
            tag_name: (tagName || (req.authUser && req.authUser.tag_name) || '').trim(),
            user_id: req.authUserId || null,
            message: String(message).trim(),
            status: 'open',
            created_at: new Date().toISOString()
        });
        res.json({ success: true, message: 'Message sent. The Muse team will reply to your email.' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/admin/contact-messages', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        res.json({ success: true, messages: await col('contact_messages').find({}).sort({ created_at: -1 }).limit(200).toArray() });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/admin/contact-messages/:id', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { action, reply_note } = req.body;
        const m = await col('contact_messages').findOne({ id: req.params.id });
        if (!m) return res.json({ success: false, error: 'Message not found' });
        await col('contact_messages').updateOne({ id: m.id }, { $set: {
            status: action === 'close' ? 'closed' : (action === 'replied' ? 'replied' : 'open'),
            reply_note: reply_note || '',
            resolved_at: new Date().toISOString()
        }});
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});
// ===== HEALTH CHECK (before catch-all!) =====
app.get('/health', (req, res) => res.status(200).json({ ok: true, db_connected: !!db }));

// ===== REDIRECTS / PAGES =====
app.get('/p/:postId', (req, res) => res.redirect('/post.html?id=' + encodeURIComponent(req.params.postId)));
app.get('/u/:tagName', (req, res) => res.redirect('/profile.html?user=' + encodeURIComponent(req.params.tagName)));
app.get('/g/:groupId', (req, res) => res.redirect('/groups.html?group=' + encodeURIComponent(req.params.groupId)));
app.get('/poll/:pollId', (req, res) => res.redirect('/polls.html?poll=' + encodeURIComponent(req.params.pollId)));
app.get('/e/:eventId', (req, res) => res.redirect('/events.html?event=' + encodeURIComponent(req.params.eventId)));

const pages = ['admin','index','login','register','centre','profile','friends','messages','notifications','slideshow','hot','wallet','groups','events','polls','stories','search','media-uploads','settings','post','bookmarks','explore','channels','shops','muse-accounts','muse-team','contact-muse','muse-ads'];
pages.forEach(p => app.get('/' + p + '.html', (req, res) => res.sendFile(path.join(__dirname, 'public', p + '.html'))));
app.get('*', (req, res) => res.sendFile(path.join(__dirname, 'public', 'index.html')));

async function startServer() {
    if (!ADMIN_KEY) console.warn('⚠️ ADMIN_KEY env missing — admin panel will stay locked.');

    // Listen FIRST so Render's health check passes even if MongoDB is slow
    app.listen(PORT, () => {
        console.log('');
        console.log('🎭  MUSE SOCIAL MEDIA SERVER');
        console.log('    Port: ' + PORT + ' | MongoDB Atlas | Cloudinary Moderation');
        console.log('');
    });

    connectDB()
        .then(async () => {
            if (db) {
                console.log('✅ MongoDB ready');
                try { await ensureMuseTeamUser(); } catch (e) { console.warn('Muse team init:', e.message); }
                try { await cleanupExpiredEvents(); await cleanupExpiredPolls(); } catch (e) {}
                setInterval(function () { cleanupExpiredEvents(); cleanupExpiredPolls(); }, 300000);
            } else {
                console.warn('⚠️  Server running WITHOUT DB — check MONGO_URI and Atlas Network Access (allow 0.0.0.0/0)');
            }
        })
        .catch(err => console.error('DB init error:', err));
}

startServer();
