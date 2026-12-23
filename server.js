const express = require('express');
const cors = require('cors');
const multer = require('multer');
const bcrypt = require('bcryptjs');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const fs = require('fs');
const { MongoClient } = require('mongodb');
const cloudinary = require('cloudinary').v2;
require('dotenv').config();

const app = express();
const PORT = process.env.PORT || 3000;

cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true
});

const MODERATION_WEBHOOK_URL = process.env.MODERATION_WEBHOOK_URL || 'https://muse-social.app/api/webhook/moderation';
const UPLOAD_PRESET = 'moderated uploads';

function uploadToCloudinary(fileBuffer, folder) {
    return new Promise((resolve, reject) => {
        const stream = cloudinary.uploader.upload_stream(
            { upload_preset: UPLOAD_PRESET, folder: folder, resource_type: 'auto', notification_url: MODERATION_WEBHOOK_URL },
            (error, result) => { if (error) return reject(error); resolve(result); }
        );
        stream.end(fileBuffer);
    });
}

const MONGO_URI = process.env.MONGO_URI || 'mongodb+srv://museadmin:9753124680musesocial1@muse-social-db.lnhptcr.mongodb.net/?appName=muse-social-db';
const DB_NAME = 'muse-social';
let db;

async function connectDB() {
    try { const client = new MongoClient(MONGO_URI); await client.connect(); db = client.db(DB_NAME); console.log('✅ MongoDB connected!'); return db; }
    catch (err) { console.error('❌ MongoDB error:', err.message); return null; }
}

const uploadDirs = ['public/uploads','public/uploads/images','public/uploads/videos','public/uploads/avatars','public/uploads/stories','public/uploads/messages'];
uploadDirs.forEach(dir => { if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true }); });

app.use(cors()); app.use(express.json()); app.use(express.static('public'));

const storage = multer.memoryStorage();
const upload = multer({ storage, limits: { fileSize: 50 * 1024 * 1024 } });
function col(name) { return db ? db.collection(name) : null; }
function escapeRegex(s) { return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function parseOptionsField(v) {
    if (Array.isArray(v)) return v;
    if (!v) return [];
    try { const a = JSON.parse(v); return Array.isArray(a) ? a : []; }
    catch (e) { return String(v).split('\n').map(s => s.trim()).filter(Boolean); }
}
function scorePost(p) { return (p.likes_count || 0) * 2 + (p.comments_count || 0) * 3 + (p.views_count || 0) * 0.5; }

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
        var alreadyAwarded = await col('leaderboard_awards').findOne({ week_key: lastWeekKey });
        if (alreadyAwarded) return;
        var weekStart = getWeekStartUTC(lastWeekDate);
        var weekEnd = new Date(weekStart.getTime() + 7 * 86400000);
        var posts = await col('posts').find({ created_at: { $gte: weekStart.toISOString(), $lt: weekEnd.toISOString() } }).toArray();
        var userScores = {};
        posts.forEach(function(p) { userScores[p.user_id] = (userScores[p.user_id] || 0) + scorePost(p); });
        var sorted = Object.entries(userScores).sort(function(a,b){ return b[1]-a[1]; }).slice(0,3);
        var awarded = [];
        for (var i=0; i<sorted.length; i++) {
            var uid = sorted[i][0];
            await col('users').updateOne({ id: uid }, { $inc: { muse_coins: 25 } });
            var u = await col('users').findOne({ id: uid });
            if (u) {
                await col('wallet_transactions').insertOne({ id: uuidv4(), user_id: uid, amount: 25, type: 'weekly_reward', description: 'Top ' + (i+1) + ' weekly Hot leaderboard reward', created_at: new Date().toISOString() });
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
    if (windowName === 'today') { var start = new Date(now); start.setUTCHours(0,0,0,0); query.created_at = { $gte: start.toISOString() }; }
    else if (windowName === 'week') { var ws = getWeekStartUTC(now); query.created_at = { $gte: ws.toISOString() }; }
    var posts = await col('posts').find(query).toArray();
    var userMap = {};
    posts.forEach(function(p) {
        var uid = p.user_id;
        if (!userMap[uid]) userMap[uid] = { user_id: uid, score: 0, likes: 0, comments: 0, views: 0, post_count: 0, posts: [] };
        userMap[uid].score += scorePost(p);
        userMap[uid].likes += (p.likes_count || 0);
        userMap[uid].comments += (p.comments_count || 0);
        userMap[uid].views += (p.views_count || 0);
        userMap[uid].post_count++;
        userMap[uid].posts.push(p);
    });
    var ranked = Object.values(userMap).sort(function(a,b){ return b.score-a.score; }).slice(0,20);
    for (var i=0; i<ranked.length; i++) {
        var entry = ranked[i];
        var u = await col('users').findOne({ id: entry.user_id });
        entry.tag_name = u ? u.tag_name : 'unknown';
        entry.avatar = u ? u.avatar || '' : '';
        entry.country_flag = u ? u.country_flag || '' : '';
        entry.rank = i+1;
        entry.score = Math.round(entry.score * 10) / 10;
        var ps = entry.posts.slice().sort(function(a,b){ if(a.media && !b.media) return -1; if(!a.media && b.media) return 1; return scorePost(b)-scorePost(a); });
        var tp = ps[0];
        entry.top_post = tp ? { id: tp.id, text: tp.text || '', media: tp.media || '', media_type: tp.media_type || '', likes_count: tp.likes_count || 0, comments_count: tp.comments_count || 0, views_count: tp.views_count || 0, created_at: tp.created_at } : null;
        delete entry.posts;
    }
    return { ranked: ranked, posts: posts };
}
async function getHottestAllTime() {
    var now = Date.now();
    if (hottestCache.data && (now - hottestCache.timestamp) < 60000) return hottestCache.data;
    var result = await computeLeaderboard('all');
    var data = result.ranked.length ? result.ranked[0] : null;
    hottestCache.data = data; hottestCache.timestamp = now; return data;
}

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

app.post('/api/auto-register', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userData = req.body;
        let user = await col('users').findOne({ id: userData.id });
        if (user) { await col('users').updateOne({ id: userData.id }, { $set: { last_seen: new Date().toISOString(), is_online: 1 } }); return res.json({ success: true, user: { id: user.id, tag_name: user.tag_name, country_flag: user.country_flag || '', avatar: user.avatar || '', bio: user.bio || '', muse_coins: user.muse_coins || 0 } }); }
        const newUser = { id: userData.id, tag_name: userData.tag_name, password_hash: '', email: '', phone: '', memorable_word: '', age: null, country: '', country_flag: userData.country_flag || '', bio: userData.bio || '', avatar: userData.avatar || '', join_date: new Date().toISOString(), last_seen: new Date().toISOString(), muse_coins: 100, is_online: 1, is_live: 0 };
        await col('users').insertOne(newUser);
        res.json({ success: true, user: { id: newUser.id, tag_name: newUser.tag_name, country_flag: newUser.country_flag, avatar: newUser.avatar, bio: newUser.bio, muse_coins: newUser.muse_coins } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/register', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { tagName, password, email, age, country, countryFlag, phone, memorableWord, memorable_word } = req.body;
        if (!tagName || tagName.length < 2) return res.json({ success: false, error: 'Tag name too short' });
        if (!password || password.length < 4) return res.json({ success: false, error: 'Password too short' });
        const exists = await col('users').findOne({ tag_name: tagName });
        if (exists) return res.json({ success: false, error: 'Tag name taken' });
        const newUser = { id: uuidv4(), tag_name: tagName, password_hash: bcrypt.hashSync(password, 10), email: email || '', phone: phone || '', memorable_word: memorableWord || memorable_word || '', age: age || null, country: country || '', country_flag: countryFlag || '', bio: '', avatar: '', join_date: new Date().toISOString(), last_seen: new Date().toISOString(), muse_coins: 100, is_online: 1, is_live: 0 };
        await col('users').insertOne(newUser);
        res.json({ success: true, user: { id: newUser.id, tag_name: newUser.tag_name, country_flag: newUser.country_flag, avatar: newUser.avatar, muse_coins: newUser.muse_coins } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/login', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { tagName, password } = req.body;
        const user = await col('users').findOne({ tag_name: tagName });
        if (!user) return res.json({ success: false, error: 'User not found' });
        if (!user.password_hash || !bcrypt.compareSync(password, user.password_hash)) return res.json({ success: false, error: 'Invalid password' });
        await col('users').updateOne({ id: user.id }, { $set: { is_online: 1, last_seen: new Date().toISOString() } });
        res.json({ success: true, user: { id: user.id, tag_name: user.tag_name, country_flag: user.country_flag || '', country: user.country || '', avatar: user.avatar || '', bio: user.bio || '', muse_coins: user.muse_coins || 0 } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/posts', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { type, userId, authorId, viewerId } = req.query;
        let query = {};
        if (type === 'slideshow') {
            query = { slideshow: true, media: { $regex: '^https?://' }, visibility: { $ne: 'friends' }, media_type: { $in: ['image', 'video'] } };
        } else if (type === 'friends' && userId) {
            const friends = await col('friends').find({ $or: [{ user_id: userId }, { friend_id: userId }], status: 'accepted' }).toArray();
            const friendIds = friends.map(f => f.user_id === userId ? f.friend_id : f.user_id);
            friendIds.push(userId);
            query.user_id = { $in: friendIds };
        } else if (authorId) {
            query.user_id = authorId;
            if (viewerId && viewerId !== authorId) {
                const friendship = await col('friends').findOne({ $or: [{ user_id: viewerId, friend_id: authorId, status: 'accepted' }, { user_id: authorId, friend_id: viewerId, status: 'accepted' }] });
                if (!friendship) query.visibility = { $ne: 'friends' };
            }
        } else {
            query.visibility = { $ne: 'friends' };
        }
        let posts = await col('posts').find(query).sort({ created_at: -1 }).limit(100).toArray();
        for (let p of posts) { const u = await col('users').findOne({ id: p.user_id }); p.tag_name = u ? u.tag_name : 'unknown'; p.avatar = u ? u.avatar || '' : ''; p.country_flag = u ? u.country_flag || '' : ''; if (p.views_count === undefined) p.views_count = 0; }
        res.json({ success: true, posts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/posts', upload.fields([{ name: 'image', maxCount: 4 }, { name: 'video', maxCount: 1 }]), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, text, visibility, slideshow } = req.body;
        if (!userId) return res.json({ success: false, error: 'User ID required' });
        let media = '', mediaType = '';
        if (req.files) {
            if (req.files.image && req.files.image.length > 0) { const urls = []; for (const f of req.files.image) { const result = await uploadToCloudinary(f.buffer, 'muse-social/images'); urls.push(result.secure_url); } media = urls.join(','); mediaType = 'image'; }
            if (req.files.video && req.files.video.length > 0) { const result = await uploadToCloudinary(req.files.video[0].buffer, 'muse-social/videos'); media = result.secure_url; mediaType = 'video'; }
        }
        const vis = visibility || 'friends';
        const hasMedia = Boolean(media && mediaType);
        const slideshowFlag = (slideshow === 'true' || slideshow === true) && hasMedia && vis !== 'friends';
        const post = { id: uuidv4(), user_id: userId, text: text || '', media, media_type: mediaType, visibility: vis, slideshow: slideshowFlag, views_count: 0, created_at: new Date().toISOString(), likes_count: 0, comments_count: 0, shares_count: 0 };
        await col('posts').insertOne(post);
        await col('users').updateOne({ id: userId }, { $inc: { muse_coins: 5 } });
        const u = await col('users').findOne({ id: userId });
        hottestCache.timestamp = 0;
        res.json({ success: true, post: { ...post, tag_name: u ? u.tag_name : 'unknown', avatar: u ? u.avatar || '' : '', country_flag: u ? u.country_flag || '' : '' } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/posts/view', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { postId } = req.body;
        if (!postId) return res.json({ success: false, error: 'Post ID required' });
        const updated = await col('posts').findOneAndUpdate({ id: postId }, { $inc: { views_count: 1 } }, { returnDocument: 'after' });
        if (!updated) return res.json({ success: false, error: 'Post not found' });
        hottestCache.timestamp = 0;
        res.json({ success: true, views_count: updated.views_count || 0 });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/post/:postId', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const post = await col('posts').findOne({ id: req.params.postId });
        if (!post) return res.json({ success: false, error: 'Post not found' });
        const u = await col('users').findOne({ id: post.user_id });
        post.tag_name = u ? u.tag_name : 'unknown'; post.avatar = u ? u.avatar || '' : ''; post.country_flag = u ? u.country_flag || '' : '';
        if (post.views_count === undefined) post.views_count = 0;
        const comments = await col('comments').find({ post_id: post.id }).sort({ created_at: 1 }).toArray();
        for (const c of comments) { const cu = await col('users').findOne({ id: c.user_id }); c.tag_name = cu ? cu.tag_name : '?'; c.avatar = cu ? cu.avatar || '' : ''; }
        res.json({ success: true, post, comments });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/posts/report', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, postId, reason } = req.body;
        if (!userId || !postId) return res.json({ success: false, error: 'Missing fields' });
        const post = await col('posts').findOne({ id: postId });
        if (!post) return res.json({ success: false, error: 'Post not found' });
        const reporter = await col('users').findOne({ id: userId });
        const reported = await col('users').findOne({ id: post.user_id });
        const existing = await col('disputes').findOne({ post_id: postId, reporter_id: userId, status: 'open' });
        if (existing) return res.json({ success: true, message: 'Already reported' });
        await col('disputes').insertOne({ id: uuidv4(), type: 'post', post_id: postId, reporter_id: userId, reporter: reporter ? reporter.tag_name : 'unknown', reported_user_id: post.user_id, reported_user: reported ? reported.tag_name : 'unknown', reason: reason || 'No reason provided', status: 'open', created_at: new Date().toISOString() });
        res.json({ success: true, message: 'Post reported to admin' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/posts/delete', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, postId } = req.body; const result = await col('posts').deleteOne({ id: postId, user_id: userId }); if (result.deletedCount === 0) return res.json({ success: false, error: 'Post not found or not yours' }); await col('likes').deleteMany({ post_id: postId }); await col('comments').deleteMany({ post_id: postId }); await col('bookmarks').deleteMany({ post_id: postId }); hottestCache.timestamp = 0; res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/posts/hot', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        await checkAndAwardWeeklyLeaderboard();
        var windowName = req.query.window || 'today';
        if (windowName !== 'today' && windowName !== 'week' && windowName !== 'all') windowName = 'today';
        var result = await computeLeaderboard(windowName);
        var tagCounts = {};
        result.posts.forEach(function(p) { var tags = (p.text || '').match(/#[\w-]+/g) || []; tags.forEach(function(t) { var clean = t.toLowerCase(); tagCounts[clean] = (tagCounts[clean] || 0) + 1; }); });
        var trendingTags = Object.entries(tagCounts).sort(function(a,b){ return b[1]-a[1]; }).slice(0,15).map(function(e){ return { tag: e[0], count: e[1] }; });
        var hottestAllTime = await getHottestAllTime();
        res.json({ success: true, window: windowName, leaderboard: result.ranked, trending_tags: trendingTags, hottest_all_time: hottestAllTime });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/posts/tag', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        var tag = (req.query.tag || '').trim();
        if (!tag) return res.json({ success: false, error: 'Tag required' });
        var pattern = tag.startsWith('#') ? tag : '#' + tag;
        var regex = new RegExp(escapeRegex(pattern), 'i');
        var posts = await col('posts').find({ text: regex, visibility: { $ne: 'friends' } }).sort({ created_at: -1 }).limit(30).toArray();
        for (var p of posts) { var u = await col('users').findOne({ id: p.user_id }); p.tag_name = u ? u.tag_name : 'unknown'; p.avatar = u ? u.avatar || '' : ''; p.country_flag = u ? u.country_flag || '' : ''; }
        res.json({ success: true, posts: posts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/like', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, postId } = req.body; const existing = await col('likes').findOne({ user_id: userId, post_id: postId }); if (existing) { await col('likes').deleteOne({ user_id: userId, post_id: postId }); await col('posts').updateOne({ id: postId }, { $inc: { likes_count: -1 } }); hottestCache.timestamp = 0; return res.json({ success: true, liked: false }); } await col('likes').insertOne({ user_id: userId, post_id: postId, created_at: new Date().toISOString() }); await col('posts').updateOne({ id: postId }, { $inc: { likes_count: 1 } }); hottestCache.timestamp = 0; const post = await col('posts').findOne({ id: postId }); if (post && post.user_id !== userId) { const liker = await col('users').findOne({ id: userId }); await col('notifications').insertOne({ id: uuidv4(), user_id: post.user_id, from_user_id: userId, type: 'like', post_id: postId, text: (liker ? liker.tag_name : 'Someone') + ' liked your post', is_read: false, created_at: new Date().toISOString() }); } res.json({ success: true, liked: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/comments', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, postId, text } = req.body; if (!text || text.length > 300) return res.json({ success: false, error: 'Invalid comment' }); const comment = { id: uuidv4(), user_id: userId, post_id: postId, text, created_at: new Date().toISOString() }; await col('comments').insertOne(comment); await col('posts').updateOne({ id: postId }, { $inc: { comments_count: 1 } }); hottestCache.timestamp = 0; const post = await col('posts').findOne({ id: postId }); if (post && post.user_id !== userId) { const commenter = await col('users').findOne({ id: userId }); await col('notifications').insertOne({ id: uuidv4(), user_id: post.user_id, from_user_id: userId, type: 'comment', post_id: postId, text: (commenter ? commenter.tag_name : 'Someone') + ' commented on your post', is_read: false, created_at: new Date().toISOString() }); } const u = await col('users').findOne({ id: userId }); res.json({ success: true, comment: { ...comment, tag_name: u ? u.tag_name : '?', avatar: u ? u.avatar || '' : '' } }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/comments/:postId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const comments = await col('comments').find({ post_id: req.params.postId }).sort({ created_at: 1 }).toArray(); for (let c of comments) { const u = await col('users').findOne({ id: c.user_id }); c.tag_name = u ? u.tag_name : '?'; } res.json({ success: true, comments }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/friends/:userId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const friends = await col('friends').find({ $or: [{ user_id: req.params.userId }, { friend_id: req.params.userId }], status: 'accepted' }).toArray(); const result = []; for (let f of friends) { const fid = f.user_id === req.params.userId ? f.friend_id : f.user_id; const u = await col('users').findOne({ id: fid }); result.push({ id: fid, tag_name: u ? u.tag_name : '?', avatar: u ? u.avatar || '' : '', country_flag: u ? u.country_flag || '' : '', is_online: u ? u.is_online : 0, friends_since: f.created_at }); } res.json({ success: true, friends: result }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/friends/request', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, friendTagName } = req.body; const friend = await col('users').findOne({ tag_name: friendTagName }); if (!friend) return res.json({ success: false, error: 'User not found' }); if (friend.id === userId) return res.json({ success: false, error: 'Cannot add yourself' }); const exists = await col('friends').findOne({ $or: [{ user_id: userId, friend_id: friend.id }, { user_id: friend.id, friend_id: userId }] }); if (exists) return res.json({ success: false, error: 'Already friends' }); await col('friends').insertOne({ id: uuidv4(), user_id: userId, friend_id: friend.id, status: 'pending', created_at: new Date().toISOString() }); const requester = await col('users').findOne({ id: userId }); await col('notifications').insertOne({ id: uuidv4(), user_id: friend.id, from_user_id: userId, type: 'friend_request', text: (requester ? requester.tag_name : 'Someone') + ' sent you a friend request', is_read: false, created_at: new Date().toISOString() }); res.json({ success: true, message: 'Friend request sent' }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/friends/respond', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, friendId, action } = req.body;
        if (action === 'accept') await col('friends').updateOne({ user_id: friendId, friend_id: userId, status: 'pending' }, { $set: { status: 'accepted' } });
        else await col('friends').deleteMany({ user_id: friendId, friend_id: userId, status: 'pending' });
        await col('notifications').deleteMany({ user_id: userId, from_user_id: friendId, type: 'friend_request' });
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/messages/:userId/:friendId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const msgs = await col('messages').find({ $or: [{ sender_id: req.params.userId, receiver_id: req.params.friendId }, { sender_id: req.params.friendId, receiver_id: req.params.userId }] }).sort({ created_at: 1 }).limit(100).toArray(); for (let m of msgs) { const u = await col('users').findOne({ id: m.sender_id }); m.sender_name = u ? u.tag_name : '?'; } await col('messages').updateMany({ receiver_id: req.params.userId, sender_id: req.params.friendId }, { $set: { is_read: true } }); res.json({ success: true, messages: msgs }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/messages', upload.fields([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }]), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { senderId, receiverId, text } = req.body;
        let media = '', mediaType = '';
        if (req.files) {
            if (req.files.image && req.files.image.length > 0) { const result = await uploadToCloudinary(req.files.image[0].buffer, 'muse-social/messages'); media = result.secure_url; mediaType = 'image'; }
            if (req.files.video && req.files.video.length > 0) { const result = await uploadToCloudinary(req.files.video[0].buffer, 'muse-social/messages'); media = result.secure_url; mediaType = 'video'; }
        }
        const msg = { id: uuidv4(), sender_id: senderId, receiver_id: receiverId, text: text || '', media, media_type: mediaType, is_read: false, created_at: new Date().toISOString() };
        await col('messages').insertOne(msg);
        res.json({ success: true, message: msg });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/conversations/:userId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const userId = req.params.userId; const msgs = await col('messages').find({ $or: [{ sender_id: userId }, { receiver_id: userId }] }).toArray(); const involved = {}; msgs.forEach(m => { if (m.sender_id === userId) involved[m.receiver_id] = true; if (m.receiver_id === userId) involved[m.sender_id] = true; }); const conversations = []; for (let otherId of Object.keys(involved)) { const u = await col('users').findOne({ id: otherId }); const lastMsg = await col('messages').findOne({ $or: [{ sender_id: userId, receiver_id: otherId }, { sender_id: otherId, receiver_id: userId }] }, { sort: { created_at: -1 } }); const unread = await col('messages').countDocuments({ receiver_id: userId, sender_id: otherId, is_read: false }); conversations.push({ other_user_id: otherId, tag_name: u ? u.tag_name : '?', avatar: u ? u.avatar || '' : '', is_online: u ? u.is_online : 0, last_message: lastMsg ? (lastMsg.media ? '📎 Media' : lastMsg.text) : 'Start chatting', unread }); } res.json({ success: true, conversations }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/messages/delete', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, messageId } = req.body; await col('messages').deleteOne({ id: messageId, sender_id: userId }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/messages/delete-conversation', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, friendId } = req.body; await col('messages').deleteMany({ $or: [{ sender_id: userId, receiver_id: friendId }, { sender_id: friendId, receiver_id: userId }] }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/profile/:userId', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        let user = await col('users').findOne({ id: req.params.userId });
        if (!user) user = await col('users').findOne({ tag_name: { $regex: '^' + escapeRegex(req.params.userId) + '$', $options: 'i' } });
        if (!user) return res.json({ success: false, error: 'User not found' });
        const postCount = await col('posts').countDocuments({ user_id: user.id });
        const friendCount = await col('friends').countDocuments({ $or: [{ user_id: user.id }, { friend_id: user.id }], status: 'accepted' });
        res.json({ success: true, user: { id: user.id, tag_name: user.tag_name, avatar: user.avatar || '', bio: user.bio || '', country: user.country || '', country_flag: user.country_flag || '', join_date: user.join_date, muse_coins: user.muse_coins || 0 }, stats: { posts: postCount, friends: friendCount } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/account/recovery/:userId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const user = await col('users').findOne({ id: req.params.userId }); if (!user) return res.json({ success: false, error: 'User not found' }); res.json({ success: true, email: user.email || '', phone: user.phone || '', memorable_word: user.memorable_word || '', country: user.country || '' }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/profile/update', upload.single('avatar'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, bio, tagName, countryFlag, country, email, phone, memorableWord, memorable_word } = req.body;
        const update = {};
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/avatars'); update.avatar = result.secure_url; }
        if (bio !== undefined) update.bio = bio;
        if (tagName) { const existing = await col('users').findOne({ tag_name: tagName, id: { $ne: userId } }); if (existing) return res.json({ success: false, error: 'Tag name already taken' }); update.tag_name = tagName; }
        if (countryFlag !== undefined) update.country_flag = countryFlag;
        if (country !== undefined) update.country = country;
        if (email !== undefined) update.email = email;
        if (phone !== undefined) update.phone = phone;
        const mw = memorableWord !== undefined ? memorableWord : memorable_word;
        if (mw !== undefined) update.memorable_word = mw;
        await col('users').updateOne({ id: userId }, { $set: update });
        const user = await col('users').findOne({ id: userId });
        res.json({ success: true, user: { id: user.id, tag_name: user.tag_name, avatar: user.avatar || '', bio: user.bio || '', country: user.country || '', country_flag: user.country_flag || '', muse_coins: user.muse_coins || 0, email: user.email || '', phone: user.phone || '', memorable_word: user.memorable_word || '' } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/notifications/:userId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const notifications = await col('notifications').find({ user_id: req.params.userId }).sort({ created_at: -1 }).limit(50).toArray(); for (let n of notifications) { const u = await col('users').findOne({ id: n.from_user_id }); n.from_tag_name = u ? u.tag_name : ''; } const unread = await col('notifications').countDocuments({ user_id: req.params.userId, is_read: false }); res.json({ success: true, notifications, unread }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/notifications/read', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, notificationId } = req.body; if (notificationId) await col('notifications').updateOne({ id: notificationId, user_id: userId }, { $set: { is_read: true } }); else await col('notifications').updateMany({ user_id: userId }, { $set: { is_read: true } }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/search', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const q = (req.query.q || '').trim();
        if (!q) return res.json({ success: true, users: [], posts: [] });
        const qNoHash = q.startsWith('#') ? q.substring(1) : q;
        const users = await col('users').find({ tag_name: { $regex: escapeRegex(qNoHash), $options: 'i' } }).limit(20).toArray();
        const matchingUserIds = users.map(u => u.id);
        const postQuery = { visibility: { $ne: 'friends' }, $or: [{ text: { $regex: escapeRegex(q), $options: 'i' } }, { text: { $regex: escapeRegex(qNoHash), $options: 'i' } }] };
        if (matchingUserIds.length > 0) postQuery.$or.push({ user_id: { $in: matchingUserIds } });
        const posts = await col('posts').find(postQuery).sort({ created_at: -1 }).limit(30).toArray();
        for (let p of posts) { const u = await col('users').findOne({ id: p.user_id }); p.tag_name = u ? u.tag_name : 'unknown'; p.avatar = u ? u.avatar || '' : ''; p.country_flag = u ? u.country_flag || '' : ''; }
        res.json({ success: true, users: users.map(u => ({ id: u.id, tag_name: u.tag_name, avatar: u.avatar || '', country_flag: u.country_flag || '' })), posts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/bookmarks', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, postId } = req.body; const existing = await col('bookmarks').findOne({ user_id: userId, post_id: postId }); if (existing) { await col('bookmarks').deleteOne({ user_id: userId, post_id: postId }); return res.json({ success: true, bookmarked: false }); } await col('bookmarks').insertOne({ user_id: userId, post_id: postId, created_at: new Date().toISOString() }); res.json({ success: true, bookmarked: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/bookmarks/:userId', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const bms = await col('bookmarks').find({ user_id: req.params.userId }).sort({ created_at: -1 }).toArray();
        const posts = [];
        for (const b of bms) { const p = await col('posts').findOne({ id: b.post_id }); if (p) { const u = await col('users').findOne({ id: p.user_id }); p.tag_name = u ? u.tag_name : 'unknown'; p.avatar = u ? u.avatar || '' : ''; p.country_flag = u ? u.country_flag || '' : ''; posts.push(p); } }
        res.json({ success: true, posts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/wallet/:userId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const user = await col('users').findOne({ id: req.params.userId }); const transactions = await col('wallet_transactions').find({ user_id: req.params.userId }).sort({ created_at: -1 }).limit(50).toArray(); res.json({ success: true, balance: user ? (user.muse_coins || 0) : 0, transactions }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/wallet/send', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { fromUserId, toTagName, amount } = req.body; const amt = parseInt(amount); const sender = await col('users').findOne({ id: fromUserId }); if (!sender || (sender.muse_coins || 0) < amt) return res.json({ success: false, error: 'Insufficient coins' }); const receiver = await col('users').findOne({ tag_name: toTagName }); if (!receiver) return res.json({ success: false, error: 'User not found' }); await col('users').updateOne({ id: fromUserId }, { $inc: { muse_coins: -amt } }); await col('users').updateOne({ id: receiver.id }, { $inc: { muse_coins: amt } }); await col('wallet_transactions').insertOne({ id: uuidv4(), user_id: fromUserId, amount: -amt, type: 'send', description: 'Sent to ' + receiver.tag_name, created_at: new Date().toISOString() }); await col('wallet_transactions').insertOne({ id: uuidv4(), user_id: receiver.id, amount: amt, type: 'receive', description: 'Received from ' + sender.tag_name, created_at: new Date().toISOString() }); res.json({ success: true, newBalance: (sender.muse_coins || 0) - amt }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/stories', upload.single('story'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, type, text } = req.body;
        if (!userId) return res.json({ success: false, error: 'User ID required' });
        let media = '', mediaType = 'text';
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/stories'); media = result.secure_url; mediaType = (req.file.mimetype || '').startsWith('video/') ? 'video' : 'image'; }
        else if (type === 'text' || text) { if (!text || !text.trim()) return res.json({ success: false, error: 'Story text required' }); mediaType = 'text'; }
        else return res.json({ success: false, error: 'No story file or text uploaded' });
        const story = { id: uuidv4(), user_id: userId, media, media_type: mediaType, text: text || '', created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString() };
        await col('stories').insertOne(story);
        res.json({ success: true, story });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/stories/delete', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, storyId } = req.body; const result = await col('stories').deleteOne({ id: storyId, user_id: userId }); res.json({ success: true, deleted: result.deletedCount || 0 }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/stories/:userId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const now = new Date(); const friendIds = [req.params.userId]; const friends = await col('friends').find({ $or: [{ user_id: req.params.userId }, { friend_id: req.params.userId }], status: 'accepted' }).toArray(); friends.forEach(f => friendIds.push(f.user_id === req.params.userId ? f.friend_id : f.user_id)); const stories = await col('stories').find({ user_id: { $in: friendIds }, expires_at: { $gt: now.toISOString() } }).sort({ created_at: -1 }).toArray(); for (let s of stories) { const u = await col('users').findOne({ id: s.user_id }); s.tag_name = u ? u.tag_name : 'unknown'; } res.json({ success: true, stories }); } catch (err) { res.json({ success: false, error: err.message }); }
});

// ==================== WEB SEARCH ====================
app.get('/api/websearch', async (req, res) => {
    try {
        const q = (req.query.q || '').trim();
        if (!q) return res.json({ success: true, results: [] });
        const results = [];
        try {
            const ddgUrl = 'https://api.duckduckgo.com/?q=' + encodeURIComponent(q) + '&format=json&no_html=1&skip_disambig=1';
            const r = await fetch(ddgUrl, { headers: { 'User-Agent': 'MuseSocial/1.0' } });
            const data = await r.json();
            if (data.AbstractText && data.AbstractURL) results.push({ title: data.Heading || q, url: data.AbstractURL, snippet: data.AbstractText, source: data.AbstractSource || 'DuckDuckGo' });
            if (Array.isArray(data.RelatedTopics)) {
                data.RelatedTopics.forEach(function(t) {
                    if (t.FirstURL && t.Text) results.push({ title: t.Text.split(' - ')[0], url: t.FirstURL, snippet: t.Text, source: 'DuckDuckGo' });
                    else if (t.Topics) t.Topics.forEach(function(tt) { if (tt.FirstURL && tt.Text) results.push({ title: tt.Text.split(' - ')[0], url: tt.FirstURL, snippet: tt.Text, source: 'DuckDuckGo' }); });
                });
            }
        } catch (e) {}
        results.push({ title: q + ' — Google Search', url: 'https://www.google.com/search?q=' + encodeURIComponent(q), snippet: 'Search the web with Google', source: 'Google' });
        results.push({ title: q + ' — Bing Search', url: 'https://www.bing.com/search?q=' + encodeURIComponent(q), snippet: 'Search the web with Bing', source: 'Bing' });
        results.push({ title: q + ' — DuckDuckGo', url: 'https://duckduckgo.com/?q=' + encodeURIComponent(q), snippet: 'Search the web with DuckDuckGo', source: 'DuckDuckGo' });
        results.push({ title: q + ' on YouTube', url: 'https://www.youtube.com/results?search_query=' + encodeURIComponent(q), snippet: 'Search videos on YouTube', source: 'YouTube' });
        res.json({ success: true, results: results.slice(0, 20) });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ==================== CHANNELS ====================
app.get('/api/channels', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        const channels = await col('channels').find({}).sort({ created_at: -1 }).toArray();
        const out = [];
        for (const c of channels) {
            const owner = await col('users').findOne({ id: c.user_id });
            const subCount = await col('channel_subscriptions').countDocuments({ channel_id: c.id });
            const postCount = await col('channel_posts').countDocuments({ channel_id: c.id });
            const sub = userId ? await col('channel_subscriptions').findOne({ channel_id: c.id, user_id: userId }) : null;
            out.push({ id: c.id, user_id: c.user_id, owner_tag: owner ? owner.tag_name : 'unknown', owner_avatar: owner ? owner.avatar || '' : '', name: c.name, bio: c.bio || '', avatar: c.avatar || '', category: c.category || '', subscriber_count: subCount, post_count: postCount, is_subscribed: !!sub, is_owner: c.user_id === userId });
        }
        res.json({ success: true, channels: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/channels/subscribed/:userId', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const subs = await col('channel_subscriptions').find({ user_id: req.params.userId }).toArray();
        const channels = [];
        for (const s of subs) {
            const c = await col('channels').findOne({ id: s.channel_id });
            if (!c) continue;
            const owner = await col('users').findOne({ id: c.user_id });
            const subCount = await col('channel_subscriptions').countDocuments({ channel_id: c.id });
            const postCount = await col('channel_posts').countDocuments({ channel_id: c.id });
            channels.push({ id: c.id, user_id: c.user_id, owner_tag: owner ? owner.tag_name : 'unknown', owner_avatar: owner ? owner.avatar || '' : '', name: c.name, bio: c.bio || '', avatar: c.avatar || '', category: c.category || '', subscriber_count: subCount, post_count: postCount, is_subscribed: true, is_owner: c.user_id === req.params.userId });
        }
        res.json({ success: true, channels });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/channels', upload.single('avatar'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, name, bio, category } = req.body;
        if (!userId || !name || !name.trim()) return res.json({ success: false, error: 'Channel name required' });
        let avatar = '';
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/channels'); avatar = result.secure_url; }
        const channel = { id: uuidv4(), user_id: userId, name: name.trim(), bio: bio || '', avatar, category: category || '', created_at: new Date().toISOString() };
        await col('channels').insertOne(channel);
        res.json({ success: true, channel });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/channels/:id', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        const c = await col('channels').findOne({ id: req.params.id });
        if (!c) return res.json({ success: false, error: 'Channel not found' });
        const owner = await col('users').findOne({ id: c.user_id });
        const subCount = await col('channel_subscriptions').countDocuments({ channel_id: c.id });
        const postCount = await col('channel_posts').countDocuments({ channel_id: c.id });
        const sub = userId ? await col('channel_subscriptions').findOne({ channel_id: c.id, user_id: userId }) : null;
        res.json({ success: true, channel: { id: c.id, user_id: c.user_id, owner_tag: owner ? owner.tag_name : 'unknown', owner_avatar: owner ? owner.avatar || '' : '', name: c.name, bio: c.bio || '', avatar: c.avatar || '', category: c.category || '', subscriber_count: subCount, post_count: postCount, is_subscribed: !!sub, is_owner: c.user_id === userId } });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/channels/:id/subscribe', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId } = req.body;
        const channel = await col('channels').findOne({ id: req.params.id });
        if (!channel) return res.json({ success: false, error: 'Channel not found' });
        if (channel.user_id === userId) return res.json({ success: false, error: 'Cannot subscribe to your own channel' });
        const existing = await col('channel_subscriptions').findOne({ channel_id: channel.id, user_id: userId });
        let subscribed;
        if (existing) { await col('channel_subscriptions').deleteOne({ channel_id: channel.id, user_id: userId }); subscribed = false; }
        else {
            await col('channel_subscriptions').insertOne({ id: uuidv4(), channel_id: channel.id, user_id: userId, created_at: new Date().toISOString() });
            subscribed = true;
            await col('notifications').insertOne({ id: uuidv4(), user_id: channel.user_id, from_user_id: userId, channel_id: channel.id, type: 'channel_subscribe', text: (await col('users').findOne({ id: userId }))?.tag_name + ' subscribed to your channel ' + channel.name, is_read: false, created_at: new Date().toISOString() });
        }
        const subCount = await col('channel_subscriptions').countDocuments({ channel_id: channel.id });
        res.json({ success: true, subscribed, subscriber_count: subCount });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/channels/:id/posts', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const viewerId = req.query.viewerId || '';
        const c = await col('channels').findOne({ id: req.params.id });
        if (!c) return res.json({ success: false, error: 'Channel not found' });
        const posts = await col('channel_posts').find({ channel_id: c.id }).sort({ created_at: -1 }).limit(50).toArray();
        for (const p of posts) {
            if (viewerId) {
                const liked = await col('channel_likes').findOne({ channel_post_id: p.id, user_id: viewerId });
                const viewed = await col('channel_views').findOne({ channel_post_id: p.id, user_id: viewerId });
                p.liked = !!liked; p.viewed = !!viewed;
            } else { p.liked = false; p.viewed = false; }
        }
        res.json({ success: true, posts });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/channels/:id/posts', upload.single('media'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, title, description } = req.body;
        const c = await col('channels').findOne({ id: req.params.id });
        if (!c) return res.json({ success: false, error: 'Channel not found' });
        if (c.user_id !== userId) return res.json({ success: false, error: 'Only the channel owner can post' });
        if (!req.file) return res.json({ success: false, error: 'Media file required' });
        const result = await uploadToCloudinary(req.file.buffer, 'muse-social/channel-posts');
        const mediaType = (req.file.mimetype || '').startsWith('video/') ? 'video' : 'image';
        const post = { id: uuidv4(), channel_id: c.id, title: title || '', description: description || '', media: result.secure_url, media_type: mediaType, views_count: 0, likes_count: 0, created_at: new Date().toISOString() };
        await col('channel_posts').insertOne(post);
        res.json({ success: true, post });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/channels/posts/:postId/view', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId } = req.body;
        const post = await col('channel_posts').findOne({ id: req.params.postId });
        if (!post) return res.json({ success: false, error: 'Post not found' });
        const channel = await col('channels').findOne({ id: post.channel_id });
        if (!channel) return res.json({ success: false, error: 'Channel not found' });
        if (userId && userId !== channel.user_id) {
            const already = await col('channel_views').findOne({ channel_post_id: post.id, user_id: userId });
            if (!already) {
                await col('channel_views').insertOne({ id: uuidv4(), channel_post_id: post.id, user_id: userId, created_at: new Date().toISOString() });
                await col('channel_posts').updateOne({ id: post.id }, { $inc: { views_count: 1 } });
                await col('users').updateOne({ id: channel.user_id }, { $inc: { muse_coins: 1 } });
                await col('wallet_transactions').insertOne({ id: uuidv4(), user_id: channel.user_id, amount: 1, type: 'channel_view', description: 'View reward for channel post: ' + (post.title || post.id), created_at: new Date().toISOString() });
            }
        }
        const updated = await col('channel_posts').findOne({ id: post.id });
        res.json({ success: true, views_count: updated ? updated.views_count : post.views_count });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/channels/posts/:postId/like', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId } = req.body;
        const post = await col('channel_posts').findOne({ id: req.params.postId });
        if (!post) return res.json({ success: false, error: 'Post not found' });
        const channel = await col('channels').findOne({ id: post.channel_id });
        if (!channel) return res.json({ success: false, error: 'Channel not found' });
        const existing = await col('channel_likes').findOne({ channel_post_id: post.id, user_id: userId });
        let liked;
        if (existing) {
            await col('channel_likes').deleteOne({ channel_post_id: post.id, user_id: userId });
            await col('channel_posts').updateOne({ id: post.id }, { $inc: { likes_count: -1 } });
            await col('users').updateOne({ id: channel.user_id, muse_coins: { $gte: 2 } }, { $inc: { muse_coins: -2 } });
            liked = false;
        } else {
            await col('channel_likes').insertOne({ id: uuidv4(), channel_post_id: post.id, user_id: userId, created_at: new Date().toISOString() });
            await col('channel_posts').updateOne({ id: post.id }, { $inc: { likes_count: 1 } });
            await col('users').updateOne({ id: channel.user_id }, { $inc: { muse_coins: 2 } });
            await col('wallet_transactions').insertOne({ id: uuidv4(), user_id: channel.user_id, amount: 2, type: 'channel_like', description: 'Like reward for channel post: ' + (post.title || post.id), created_at: new Date().toISOString() });
            liked = true;
        }
        const updated = await col('channel_posts').findOne({ id: post.id });
        res.json({ success: true, liked, likes_count: updated ? updated.likes_count : post.likes_count });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ==================== SHOPS ====================
app.get('/api/shops', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        const shops = await col('shops').find({}).sort({ created_at: -1 }).toArray();
        const out = [];
        for (const s of shops) {
            const owner = await col('users').findOne({ id: s.user_id });
            const productCount = await col('products').countDocuments({ shop_id: s.id });
            out.push({ id: s.id, user_id: s.user_id, owner_tag: owner ? owner.tag_name : 'unknown', owner_avatar: owner ? owner.avatar || '' : '', name: s.name, bio: s.bio || '', avatar: s.avatar || '', product_count: productCount, is_owner: s.user_id === userId });
        }
        res.json({ success: true, shops: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/shops', upload.single('avatar'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, name, bio } = req.body;
        if (!userId || !name || !name.trim()) return res.json({ success: false, error: 'Shop name required' });
        let avatar = '';
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/shops'); avatar = result.secure_url; }
        const shop = { id: uuidv4(), user_id: userId, name: name.trim(), bio: bio || '', avatar, created_at: new Date().toISOString() };
        await col('shops').insertOne(shop);
        res.json({ success: true, shop });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/shops/:id', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        const s = await col('shops').findOne({ id: req.params.id });
        if (!s) return res.json({ success: false, error: 'Shop not found' });
        const owner = await col('users').findOne({ id: s.user_id });
        const products = await col('products').find({ shop_id: s.id }).sort({ created_at: -1 }).toArray();
        res.json({ success: true, shop: { id: s.id, user_id: s.user_id, owner_tag: owner ? owner.tag_name : 'unknown', owner_avatar: owner ? owner.avatar || '' : '', name: s.name, bio: s.bio || '', avatar: s.avatar || '', product_count: products.length, is_owner: s.user_id === userId }, products });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/shops/:id/products', upload.single('image'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, title, description, price, condition } = req.body;
        const s = await col('shops').findOne({ id: req.params.id });
        if (!s) return res.json({ success: false, error: 'Shop not found' });
        if (s.user_id !== userId) return res.json({ success: false, error: 'Only the shop owner can add products' });
        if (!title || !title.trim()) return res.json({ success: false, error: 'Product title required' });
        if (!req.file) return res.json({ success: false, error: 'Product image required' });
        const result = await uploadToCloudinary(req.file.buffer, 'muse-social/products');
        const product = { id: uuidv4(), shop_id: s.id, user_id: s.user_id, title: title.trim(), description: description || '', price: price || '', condition: condition || 'new', image: result.secure_url, created_at: new Date().toISOString() };
        await col('products').insertOne(product);
        res.json({ success: true, product });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

// ==================== GROUPS ====================
app.get('/api/groups', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        const groups = await col('groups').find({}).sort({ created_at: -1 }).toArray();
        const result = [];
        for (const g of groups) {
            const creator = await col('users').findOne({ id: g.creator_id });
            const members = g.members || [];
            const requests = g.join_requests || [];
            const isMember = members.indexOf(userId) !== -1;
            const isCreator = g.creator_id === userId;
            const pending = requests.find(r => r.user_id === userId);
            result.push({ id: g.id, creator_id: g.creator_id, creator_name: creator ? creator.tag_name : 'unknown', name: g.name, description: g.description || '', privacy: g.privacy || 'public', image: g.image || '', member_count: members.length, is_member: isMember, is_creator: isCreator, is_pending: !!pending, pending_count: requests.length, join_requests: isCreator ? requests : [] });
        }
        res.json({ success: true, groups: result });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/groups/:groupId/members', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const g = await col('groups').findOne({ id: req.params.groupId });
        if (!g) return res.json({ success: false, error: 'Group not found' });
        const members = [];
        for (const uid of (g.members || [])) { const u = await col('users').findOne({ id: uid }); if (u) members.push({ id: u.id, tag_name: u.tag_name, avatar: u.avatar || '', country_flag: u.country_flag || '' }); }
        res.json({ success: true, members });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/groups', upload.single('image'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, name, description, privacy } = req.body;
        if (!userId || !name || !name.trim()) return res.json({ success: false, error: 'Group name required' });
        let image = '';
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/groups'); image = result.secure_url; }
        const group = { id: uuidv4(), creator_id: userId, name: name.trim(), description: description || '', privacy: privacy === 'private' ? 'private' : 'public', image, members: [userId], join_requests: [], created_at: new Date().toISOString() };
        await col('groups').insertOne(group);
        res.json({ success: true, group });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/groups/:groupId/join', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId } = req.body;
        const group = await col('groups').findOne({ id: req.params.groupId });
        if (!group) return res.json({ success: false, error: 'Group not found' });
        const members = group.members || [];
        if (members.indexOf(userId) !== -1) return res.json({ success: true, status: 'joined', message: 'Already a member' });
        if ((group.privacy || 'public') === 'public') {
            await col('groups').updateOne({ id: group.id }, { $addToSet: { members: userId } });
            const requester = await col('users').findOne({ id: userId });
            await col('notifications').insertOne({ id: uuidv4(), user_id: group.creator_id, from_user_id: userId, group_id: group.id, type: 'group_join', text: (requester ? requester.tag_name : 'Someone') + ' joined your group ' + group.name, is_read: false, created_at: new Date().toISOString() });
            return res.json({ success: true, status: 'joined', message: 'Joined group' });
        }
        const requests = group.join_requests || [];
        if (requests.find(r => r.user_id === userId)) return res.json({ success: true, status: 'pending', message: 'Request already pending' });
        const requester = await col('users').findOne({ id: userId });
        const reqEntry = { user_id: userId, tag_name: requester ? requester.tag_name : 'unknown', created_at: new Date().toISOString() };
        await col('groups').updateOne({ id: group.id }, { $push: { join_requests: reqEntry } });
        await col('notifications').insertOne({ id: uuidv4(), user_id: group.creator_id, from_user_id: userId, group_id: group.id, type: 'group_request', text: (requester ? requester.tag_name : 'Someone') + ' requested to join ' + group.name, is_read: false, created_at: new Date().toISOString() });
        res.json({ success: true, status: 'pending', message: 'Join request sent' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/groups/:groupId/requests/:requesterId/respond', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { creatorId, action } = req.body;
        const group = await col('groups').findOne({ id: req.params.groupId });
        if (!group) return res.json({ success: false, error: 'Group not found' });
        if (group.creator_id !== creatorId) return res.json({ success: false, error: 'Only the creator can respond' });
        const requesterId = req.params.requesterId;
        if (action === 'accept') {
            await col('groups').updateOne({ id: group.id }, { $addToSet: { members: requesterId }, $pull: { join_requests: { user_id: requesterId } } });
            await col('notifications').insertOne({ id: uuidv4(), user_id: requesterId, from_user_id: creatorId, group_id: group.id, type: 'group_accepted', text: 'Your request to join ' + group.name + ' was accepted', is_read: false, created_at: new Date().toISOString() });
            return res.json({ success: true, message: 'Request accepted' });
        }
        await col('groups').updateOne({ id: group.id }, { $pull: { join_requests: { user_id: requesterId } } });
        res.json({ success: true, message: 'Request rejected' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/groups/:groupId/messages', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        const group = await col('groups').findOne({ id: req.params.groupId });
        if (!group) return res.json({ success: false, error: 'Group not found' });
        const members = group.members || [];
        const isMember = members.indexOf(userId) !== -1;
        if ((group.privacy || 'public') === 'private' && !isMember && group.creator_id !== userId) return res.json({ success: false, error: 'Join the group to view messages' });
        const messages = await col('group_messages').find({ group_id: group.id }).sort({ created_at: 1 }).limit(100).toArray();
        for (let m of messages) { const u = await col('users').findOne({ id: m.sender_id }); m.sender_name = u ? u.tag_name : 'unknown'; m.sender_avatar = u ? u.avatar || '' : ''; }
        res.json({ success: true, messages });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/groups/:groupId/messages', upload.fields([{ name: 'image', maxCount: 1 }, { name: 'video', maxCount: 1 }]), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, text } = req.body;
        const group = await col('groups').findOne({ id: req.params.groupId });
        if (!group) return res.json({ success: false, error: 'Group not found' });
        const members = group.members || [];
        if (members.indexOf(userId) === -1) return res.json({ success: false, error: 'Join the group to post messages' });
        let media = '', mediaType = '';
        if (req.files) {
            if (req.files.image && req.files.image.length > 0) { const result = await uploadToCloudinary(req.files.image[0].buffer, 'muse-social/group-messages'); media = result.secure_url; mediaType = 'image'; }
            if (req.files.video && req.files.video.length > 0) { const result = await uploadToCloudinary(req.files.video[0].buffer, 'muse-social/group-messages'); media = result.secure_url; mediaType = 'video'; }
        }
        if (!text && !media) return res.json({ success: false, error: 'Message required' });
        const msg = { id: uuidv4(), group_id: group.id, sender_id: userId, text: text || '', media, media_type: mediaType, created_at: new Date().toISOString() };
        await col('group_messages').insertOne(msg);
        const u = await col('users').findOne({ id: userId }); msg.sender_name = u ? u.tag_name : 'unknown';
        res.json({ success: true, message: msg });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/groups/:groupId/leave', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId } = req.body; await col('groups').updateOne({ id: req.params.groupId }, { $pull: { members: userId } }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.delete('/api/groups/:groupId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId } = req.body; const group = await col('groups').findOne({ id: req.params.groupId }); if (!group) return res.json({ success: false, error: 'Group not found' }); if (group.creator_id !== userId) return res.json({ success: false, error: 'Only the creator can delete the group' }); await col('groups').deleteOne({ id: group.id }); await col('group_messages').deleteMany({ group_id: group.id }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/polls', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        let friendIds = [];
        if (userId) { const friends = await col('friends').find({ $or: [{ user_id: userId }, { friend_id: userId }], status: 'accepted' }).toArray(); friendIds = friends.map(f => f.user_id === userId ? f.friend_id : f.user_id); }
        const polls = await col('polls').find({}).sort({ created_at: -1 }).limit(50).toArray();
        const out = [];
        for (let p of polls) {
            const visibility = p.visibility || 'public';
            if (visibility === 'friends' && userId && p.user_id !== userId && friendIds.indexOf(p.user_id) === -1) continue;
            if (visibility === 'friends' && !userId) continue;
            const u = await col('users').findOne({ id: p.user_id });
            const votes = await col('poll_votes').find({ poll_id: p.id }).toArray();
            const counts = {}; votes.forEach(v => { counts[v.option_index] = (counts[v.option_index] || 0) + 1; });
            const votedDoc = userId ? await col('poll_votes').findOne({ user_id: userId, poll_id: p.id }) : null;
            out.push({ id: p.id, user_id: p.user_id, question: p.question, options: p.options || [], image: p.image || '', visibility, tag_name: u ? u.tag_name : 'unknown', created_at: p.created_at, votes: Object.entries(counts).map(e => ({ option_index: parseInt(e[0]), count: e[1] })), voted: !!votedDoc, myVote: votedDoc ? votedDoc.option_index : null });
        }
        res.json({ success: true, polls: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/polls', upload.single('image'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, question, visibility } = req.body;
        const options = parseOptionsField(req.body.options).filter(x => x && String(x).trim());
        if (!userId || !question || !question.trim()) return res.json({ success: false, error: 'Question required' });
        if (options.length < 2) return res.json({ success: false, error: 'At least 2 options required' });
        if (options.length > 8) return res.json({ success: false, error: 'Max 8 options' });
        let image = '';
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/polls'); image = result.secure_url; }
        const poll = { id: uuidv4(), user_id: userId, question: question.trim(), options: options.map(s => String(s).trim()), image, visibility: visibility === 'friends' ? 'friends' : 'public', created_at: new Date().toISOString() };
        await col('polls').insertOne(poll);
        res.json({ success: true, poll });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/polls/vote', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, pollId, optionIndex } = req.body; const poll = await col('polls').findOne({ id: pollId }); if (!poll) return res.json({ success: false, error: 'Poll not found' }); const existing = await col('poll_votes').findOne({ user_id: userId, poll_id: pollId }); if (existing) return res.json({ success: false, error: 'Already voted' }); await col('poll_votes').insertOne({ id: uuidv4(), user_id: userId, poll_id: pollId, option_index: optionIndex, created_at: new Date().toISOString() }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.delete('/api/polls/:pollId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId } = req.body; const poll = await col('polls').findOne({ id: req.params.pollId }); if (!poll) return res.json({ success: false, error: 'Poll not found' }); if (poll.user_id !== userId) return res.json({ success: false, error: 'Only the creator can delete this poll' }); await col('polls').deleteOne({ id: poll.id }); await col('poll_votes').deleteMany({ poll_id: poll.id }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/polls/report', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId, pollId, reason } = req.body; const poll = await col('polls').findOne({ id: pollId }); if (!poll) return res.json({ success: false, error: 'Poll not found' }); const reporter = await col('users').findOne({ id: userId }); const reported = await col('users').findOne({ id: poll.user_id }); const existing = await col('disputes').findOne({ poll_id: pollId, reporter_id: userId, status: 'open' }); if (existing) return res.json({ success: true, message: 'Already reported' }); await col('disputes').insertOne({ id: uuidv4(), type: 'poll', poll_id: pollId, reporter_id: userId, reporter: reporter ? reporter.tag_name : 'unknown', reported_user_id: poll.user_id, reported_user: reported ? reported.tag_name : 'unknown', reason: reason || 'No reason provided', status: 'open', created_at: new Date().toISOString() }); res.json({ success: true, message: 'Poll reported to admin' }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/events', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const userId = req.query.userId || '';
        let friendIds = [];
        if (userId) { const friends = await col('friends').find({ $or: [{ user_id: userId }, { friend_id: userId }], status: 'accepted' }).toArray(); friendIds = friends.map(f => f.user_id === userId ? f.friend_id : f.user_id); }
        const events = await col('events').find({}).sort({ event_date: 1 }).toArray();
        const out = [];
        for (const e of events) {
            const visibility = e.visibility || 'public';
            const isCreator = e.user_id === userId;
            const isFriend = friendIds.indexOf(e.user_id) !== -1;
            if (visibility === 'friends' && !isCreator && !isFriend) continue;
            const u = await col('users').findOne({ id: e.user_id });
            const attendeeIds = e.attendees || [];
            let attendeeDetails = [];
            for (const aid of attendeeIds) { const au = await col('users').findOne({ id: aid }); if (au) attendeeDetails.push({ id: au.id, tag_name: au.tag_name, avatar: au.avatar || '', country_flag: au.country_flag || '' }); }
            out.push({ id: e.id, user_id: e.user_id, tag_name: u ? u.tag_name : 'unknown', creator_avatar: u ? u.avatar || '' : '', title: e.title, description: e.description || '', image: e.image || '', event_date: e.event_date, location: e.location || '', visibility, attendees: attendeeIds, attendee_count: attendeeIds.length, attendee_details: attendeeDetails, created_at: e.created_at });
        }
        res.json({ success: true, events: out });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/events', upload.single('image'), async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, title, description, eventDate, location, visibility } = req.body;
        if (!userId || !title || !title.trim()) return res.json({ success: false, error: 'Title required' });
        let image = '';
        if (req.file) { const result = await uploadToCloudinary(req.file.buffer, 'muse-social/events'); image = result.secure_url; }
        const event = { id: uuidv4(), user_id: userId, title: title.trim(), description: description || '', image, event_date: eventDate || new Date().toISOString(), location: location || '', visibility: visibility === 'friends' ? 'friends' : 'public', attendees: [userId], created_at: new Date().toISOString() };
        await col('events').insertOne(event);
        res.json({ success: true, event });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/events/:eventId/rsvp', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId } = req.body;
        const event = await col('events').findOne({ id: req.params.eventId });
        if (!event) return res.json({ success: false, error: 'Event not found' });
        const attendees = event.attendees || [];
        const idx = attendees.indexOf(userId);
        if (idx > -1) {
            attendees.splice(idx, 1);
            await col('events').updateOne({ id: event.id }, { $set: { attendees } });
            res.json({ success: true, going: false });
        } else {
            attendees.push(userId);
            await col('events').updateOne({ id: event.id }, { $set: { attendees } });
            if (event.user_id !== userId) {
                const u = await col('users').findOne({ id: userId });
                await col('notifications').insertOne({ id: uuidv4(), user_id: event.user_id, from_user_id: userId, event_id: event.id, type: 'event_rsvp', text: (u ? u.tag_name : 'Someone') + ' is attending ' + event.title, is_read: false, created_at: new Date().toISOString() });
            }
            res.json({ success: true, going: true });
        }
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.delete('/api/events/:eventId', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId } = req.body; const event = await col('events').findOne({ id: req.params.eventId }); if (!event) return res.json({ success: false, error: 'Event not found' }); if (event.user_id !== userId) return res.json({ success: false, error: 'Not your event' }); await col('events').deleteOne({ id: event.id }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

const ADMIN_KEY = process.env.ADMIN_KEY || 'museadmin2026';
function checkAdmin(req, res, next) { const key = req.headers['x-admin-key']; if (key !== ADMIN_KEY) return res.json({ success: false, error: 'Unauthorized' }); next(); }

app.get('/api/admin/users', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); res.json({ success: true, users: await col('users').find({}).toArray() }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.get('/api/admin/posts', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); res.json({ success: true, posts: await col('posts').find({}).sort({ created_at: -1 }).limit(100).toArray() }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.post('/api/admin/user/:userId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { action, password } = req.body; if (action === 'block') await col('users').updateOne({ id: req.params.userId }, { $set: { blocked: true } }); else if (action === 'unblock') await col('users').updateOne({ id: req.params.userId }, { $set: { blocked: false } }); else if (action === 'reset_password') await col('users').updateOne({ id: req.params.userId }, { $set: { password_hash: bcrypt.hashSync(password, 10) } }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.delete('/api/admin/user/:userId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const uid = req.params.userId; await col('posts').deleteMany({ user_id: uid }); await col('likes').deleteMany({ user_id: uid }); await col('comments').deleteMany({ user_id: uid }); await col('friends').deleteMany({ $or: [{ user_id: uid }, { friend_id: uid }] }); await col('messages').deleteMany({ $or: [{ sender_id: uid }, { receiver_id: uid }] }); await col('notifications').deleteMany({ user_id: uid }); await col('users').deleteOne({ id: uid }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.delete('/api/admin/posts/:postId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); await col('posts').deleteOne({ id: req.params.postId }); await col('likes').deleteMany({ post_id: req.params.postId }); await col('comments').deleteMany({ post_id: req.params.postId }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.get('/api/admin/disputes', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const disputes = await col('disputes').find({}).sort({ created_at: -1 }).limit(100).toArray(); res.json({ success: true, disputes }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.post('/api/admin/disputes/:disputeId', checkAdmin, async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { action } = req.body;
        const dispute = await col('disputes').findOne({ id: req.params.disputeId });
        if (!dispute) return res.json({ success: false, error: 'Dispute not found' });
        if (action === 'delete_post' && dispute.post_id) { await col('posts').deleteOne({ id: dispute.post_id }); await col('likes').deleteMany({ post_id: dispute.post_id }); await col('comments').deleteMany({ post_id: dispute.post_id }); await col('bookmarks').deleteMany({ post_id: dispute.post_id }); }
        if (action === 'delete_poll' && dispute.poll_id) { await col('polls').deleteOne({ id: dispute.poll_id }); await col('poll_votes').deleteMany({ poll_id: dispute.poll_id }); }
        if (action === 'block' && dispute.reported_user_id) {
            await col('users').updateOne({ id: dispute.reported_user_id }, { $set: { blocked: true } });
            const badPosts = await col('posts').find({ user_id: dispute.reported_user_id }).toArray();
            for (const p of badPosts) { await col('posts').deleteOne({ id: p.id }); await col('likes').deleteMany({ post_id: p.id }); await col('comments').deleteMany({ post_id: p.id }); await col('bookmarks').deleteMany({ post_id: p.id }); }
        }
        hottestCache.timestamp = 0;
        await col('disputes').updateOne({ id: dispute.id }, { $set: { status: action === 'dismiss' ? 'dismissed' : 'resolved', resolution: action, resolved_at: new Date().toISOString() } });
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/api/admin/password-resets', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const requests = await col('password_reset_requests').find({}).sort({ created_at: -1 }).limit(100).toArray(); res.json({ success: true, requests }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.post('/api/admin/password-resets/:requestId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { action, newPassword } = req.body; const reqDoc = await col('password_reset_requests').findOne({ id: req.params.requestId }); if (!reqDoc) return res.json({ success: false, error: 'Request not found' }); if (action === 'dismiss') { await col('password_reset_requests').updateOne({ id: reqDoc.id }, { $set: { status: 'dismissed', resolved_at: new Date().toISOString() } }); return res.json({ success: true }); } if (action === 'resolve') { let pass = newPassword; if (!pass || pass.length < 4) pass = 'Muse' + Math.floor(1000 + Math.random() * 9000); await col('users').updateOne({ id: reqDoc.user_id }, { $set: { password_hash: bcrypt.hashSync(pass, 10) } }); await col('password_reset_requests').updateOne({ id: reqDoc.id }, { $set: { status: 'resolved', resolved_at: new Date().toISOString(), temp_password: pass } }); return res.json({ success: true, temp_password: pass }); } res.json({ success: false, error: 'Invalid action' }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.get('/api/admin/groups', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const groups = await col('groups').find({}).sort({ created_at: -1 }).limit(100).toArray(); const out = []; for (const g of groups) { const creator = await col('users').findOne({ id: g.creator_id }); out.push({ id: g.id, name: g.name, description: g.description || '', privacy: g.privacy || 'public', image: g.image || '', creator_name: creator ? creator.tag_name : 'unknown', member_count: (g.members || []).length, request_count: (g.join_requests || []).length, created_at: g.created_at }); } res.json({ success: true, groups: out }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.get('/api/admin/groups/:groupId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const g = await col('groups').findOne({ id: req.params.groupId }); if (!g) return res.json({ success: false, error: 'Group not found' }); const members = []; for (const uid of (g.members || [])) { const u = await col('users').findOne({ id: uid }); if (u) members.push({ id: u.id, tag_name: u.tag_name, avatar: u.avatar || '' }); } const msgs = await col('group_messages').find({ group_id: g.id }).sort({ created_at: -1 }).limit(30).toArray(); for (const m of msgs) { const u = await col('users').findOne({ id: m.sender_id }); m.sender_name = u ? u.tag_name : 'unknown'; } const creator = await col('users').findOne({ id: g.creator_id }); res.json({ success: true, group: { id: g.id, name: g.name, description: g.description || '', privacy: g.privacy || 'public', image: g.image || '', creator_name: creator ? creator.tag_name : 'unknown', join_requests: g.join_requests || [] }, members, messages: msgs.reverse() }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.delete('/api/admin/groups/:groupId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); await col('groups').deleteOne({ id: req.params.groupId }); await col('group_messages').deleteMany({ group_id: req.params.groupId }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.get('/api/admin/events', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const events = await col('events').find({}).sort({ event_date: 1 }).limit(100).toArray(); const out = []; for (const e of events) { const u = await col('users').findOne({ id: e.user_id }); out.push({ id: e.id, title: e.title, description: e.description || '', image: e.image || '', event_date: e.event_date, location: e.location || '', visibility: e.visibility || 'public', creator_name: u ? u.tag_name : 'unknown', attendee_count: (e.attendees || []).length, created_at: e.created_at }); } res.json({ success: true, events: out }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.delete('/api/admin/events/:eventId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); await col('events').deleteOne({ id: req.params.eventId }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.get('/api/admin/polls', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const polls = await col('polls').find({}).sort({ created_at: -1 }).limit(100).toArray(); const out = []; for (const p of polls) { const u = await col('users').findOne({ id: p.user_id }); const total = await col('poll_votes').countDocuments({ poll_id: p.id }); out.push({ id: p.id, question: p.question, options: p.options || [], image: p.image || '', visibility: p.visibility || 'public', creator_name: u ? u.tag_name : 'unknown', total_votes: total, created_at: p.created_at }); } res.json({ success: true, polls: out }); } catch (err) { res.json({ success: false, error: err.message }); } });
app.delete('/api/admin/polls/:pollId', checkAdmin, async (req, res) => { try { if (!db) return res.json({ success: false, error: 'Database not connected' }); await col('polls').deleteOne({ id: req.params.pollId }); await col('poll_votes').deleteMany({ poll_id: req.params.pollId }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); } });

app.post('/api/forgot-password', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { email, phone, memorableWord, memorable_word, tagName } = req.body;
        const mw = memorableWord || memorable_word;
        if (!email || !phone || !mw) return res.json({ success: false, error: 'Email, number and memorable word are required' });
        const query = { email: { $regex: '^' + escapeRegex(email.trim()) + '$', $options: 'i' }, phone: phone.trim(), memorable_word: { $regex: '^' + escapeRegex(mw.trim()) + '$', $options: 'i' } };
        if (tagName && tagName.trim()) query.tag_name = tagName.trim();
        const user = await col('users').findOne(query);
        if (!user) return res.json({ success: false, error: 'Details do not match any account' });
        await col('password_reset_requests').insertOne({ id: uuidv4(), user_id: user.id, tag_name: user.tag_name, email: user.email, phone: user.phone, status: 'pending', created_at: new Date().toISOString() });
        res.json({ success: true, message: 'Reset request submitted. An admin will reset your password shortly.' });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/settings/password', async (req, res) => {
    try {
        if (!db) return res.json({ success: false, error: 'Database not connected' });
        const { userId, currentPassword, newPassword } = req.body;
        const user = await col('users').findOne({ id: userId });
        if (!user) return res.json({ success: false, error: 'User not found' });
        if (!newPassword || newPassword.length < 4) return res.json({ success: false, error: 'Password too short' });
        if (user.password_hash && user.password_hash.length > 0) { if (!currentPassword || !bcrypt.compareSync(currentPassword, user.password_hash)) return res.json({ success: false, error: 'Wrong current password' }); }
        await col('users').updateOne({ id: userId }, { $set: { password_hash: bcrypt.hashSync(newPassword, 10) } });
        res.json({ success: true });
    } catch (err) { res.json({ success: false, error: err.message }); }
});

app.post('/api/account/delete', async (req, res) => {
    try { if (!db) return res.json({ success: false, error: 'Database not connected' }); const { userId } = req.body; await col('posts').deleteMany({ user_id: userId }); await col('likes').deleteMany({ user_id: userId }); await col('comments').deleteMany({ user_id: userId }); await col('friends').deleteMany({ $or: [{ user_id: userId }, { friend_id: userId }] }); await col('messages').deleteMany({ $or: [{ sender_id: userId }, { receiver_id: userId }] }); await col('notifications').deleteMany({ user_id: userId }); await col('bookmarks').deleteMany({ user_id: userId }); await col('users').deleteOne({ id: userId }); res.json({ success: true }); } catch (err) { res.json({ success: false, error: err.message }); }
});

app.get('/p/:postId', (req, res) => { res.redirect('/post.html?id=' + encodeURIComponent(req.params.postId)); });
app.get('/u/:tagName', (req, res) => { res.redirect('/profile.html?user=' + encodeURIComponent(req.params.tagName)); });
app.get('/g/:groupId', (req, res) => { res.redirect('/groups.html?group=' + encodeURIComponent(req.params.groupId)); });
app.get('/poll/:pollId', (req, res) => { res.redirect('/polls.html?poll=' + encodeURIComponent(req.params.pollId)); });
app.get('/e/:eventId', (req, res) => { res.redirect('/events.html?event=' + encodeURIComponent(req.params.eventId)); });

app.get('/admin.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'admin.html')); });
app.get('/index.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });
app.get('/login.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'login.html')); });
app.get('/register.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'register.html')); });
app.get('/centre.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'centre.html')); });
app.get('/profile.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'profile.html')); });
app.get('/friends.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'friends.html')); });
app.get('/messages.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'messages.html')); });
app.get('/notifications.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'notifications.html')); });
app.get('/slideshow.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'slideshow.html')); });
app.get('/hot.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'hot.html')); });
app.get('/wallet.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'wallet.html')); });
app.get('/groups.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'groups.html')); });
app.get('/events.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'events.html')); });
app.get('/polls.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'polls.html')); });
app.get('/stories.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'stories.html')); });
app.get('/search.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'search.html')); });
app.get('/media-uploads.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'media-uploads.html')); });
app.get('/settings.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'settings.html')); });
app.get('/post.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'post.html')); });
app.get('/bookmarks.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'bookmarks.html')); });
app.get('/explore.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'explore.html')); });
app.get('/channels.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'channels.html')); });
app.get('/shops.html', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'shops.html')); });

app.get('*', (req, res) => { res.sendFile(path.join(__dirname, 'public', 'index.html')); });

async function startServer() { await connectDB(); app.listen(PORT, () => { console.log(''); console.log('🎭  MUSE SOCIAL MEDIA SERVER'); console.log('    Port: ' + PORT + ' | MongoDB Atlas | Cloudinary Moderation'); console.log(''); }); }
startServer();
