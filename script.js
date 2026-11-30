// ==========================================
// LIFTR — script.js
// ==========================================
// الجداول اللي بنستخدمها (كلها في schema.sql):
//   profiles   → بيانات العضو
//   exercises  → كتالوج التمارين (اللي بيغذي الشرائح والقائمة)
//   records    → الأرقام القياسية (PR)
//   follows    → المتابعة
//   challenges → التحديات
//
// ملاحظة: كل الكويريز بترجع error ومش بنسكت عليه.
// لو حصل خطأ، بيظهر في التوست + الكونسول.
// ==========================================

// ==========================================
// 1. المتغيرات الأساسية
// ==========================================
let currentSelectedExerciseId = null;
let isLoginMode = true;
// لينك "نسيت كلمة المرور" بيرجّعه للموقع بـ type=recovery في اللينك
let recoveryMode = /type=recovery/.test(window.location.hash) || /type=recovery/.test(window.location.search);
const recoveryLinkFailed = /error_code=/.test(window.location.hash) && /otp_expired|access_denied/.test(window.location.hash);
let currentUser = null;

// كتالوج التمارين بيتحمل من الداتابيز (مش مكتوب في الكود)
let exercisesCache = [];

// البروفايل بيتحمل من الداتابيز بعد الدخول
let userProfile = {
    full_name: '',
    gym_name: '',
    bio: '',
    body_weight: null,
    height: null,
    training_experience: null,
    avatar_url: null
};

const MUSCLE_GROUPS = ['arms', 'chest', 'back', 'shoulders', 'legs'];

const EXPERIENCE_LABELS = {
    beginner: 'مبتدئ',
    intermediate: 'متوسط',
    advanced: 'متقدم'
};

// ==========================================
// 2. أدوات صغيرة
// ==========================================

// بنهرب أي نص جاي من المستخدم قبل ما نحطه في innerHTML
// (اسم الجيم، الإيميل، البايو... كلهم ممكن يكون فيهم <script>)
function escapeHtml(value) {
    return String(value === null || value === undefined ? '' : value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

// بنقبل بس لينكات https في الفيديو
function safeUrl(url) {
    const value = String(url || '');
    return /^https:\/\//i.test(value) ? value : null;
}

function timeAgo(iso) {
    const diffMs = Date.now() - new Date(iso).getTime();
    const minutes = Math.floor(diffMs / 60000);

    if (minutes < 1) return 'منذ لحظات';
    if (minutes < 60) return `منذ ${minutes} ${minutes <= 10 ? 'دقايق' : 'دقيقة'}`;

    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `منذ ${hours} ${hours <= 10 ? 'ساعات' : 'ساعة'}`;

    const days = Math.floor(hours / 24);
    if (days < 30) return `منذ ${days} ${days <= 10 ? 'أيام' : 'يوم'}`;

    const months = Math.floor(days / 30);
    if (months < 12) return `منذ ${months} ${months <= 10 ? 'شهور' : 'شهر'}`;

    return `منذ ${Math.floor(months / 12)} سنة`;
}

function initialsOf(name) {
    const clean = String(name || '؟').trim();
    return clean.charAt(0).toUpperCase();
}

// صورة البروفايل: بنقبل بس لينكات من بكت avatars بتاع مشروعنا (مش أي لينك)
function avatarSrc(url) {
    const value = String(url || '');
    const prefix = supabaseUrl + '/storage/v1/object/public/avatars/';
    return value.startsWith(prefix) ? value : null;
}

// جوه الدايرة: الصورة لو موجودة، وإلا الحرف الأول
function avatarInner(url, name) {
    const src = avatarSrc(url);
    return src
        ? `<img class="avatar-img" src="${escapeHtml(src)}" alt="">`
        : escapeHtml(initialsOf(name));
}

// ==========================================
// 3. تشغيل التطبيق وفحص الجلسة
// ==========================================
window.addEventListener('DOMContentLoaded', async () => {
    try {
        const { data: { session }, error } = await supabaseClient.auth.getSession();
        if (error) throw error;

        if (recoveryMode && session) {
            showAuth();
            openResetModal();
        } else if (session) {
            currentUser = session.user;
            await enterApp();
        } else {
            recoveryMode = false;
            showAuth();
            if (recoveryLinkFailed) {
                showToast('لينك تغيير كلمة المرور انتهت صلاحيته. اطلب لينك جديد.', 'error');
                history.replaceState(null, '', appReturnUrl());
            }
        }
    } catch (err) {
        console.error('Session Error:', err);
        showAuth();
    }

    // لو رجع من جوجل أو الجلسة اتغيرت
    supabaseClient.auth.onAuthStateChange(async (event, session) => {
        if (event === 'PASSWORD_RECOVERY') {
            recoveryMode = true;
            showAuth();
            openResetModal();
            return;
        }
        if (event === 'SIGNED_IN' && session && !currentUser && !recoveryMode) {
            currentUser = session.user;
            await enterApp();
        }
        if (event === 'SIGNED_OUT') {
            currentUser = null;
            showAuth();
        }
    });
});

function showApp() {
    document.getElementById('auth-screen').classList.add('hidden');
    document.getElementById('main-app-shell').classList.remove('hidden');
}

function showAuth() {
    document.getElementById('main-app-shell').classList.add('hidden');
    document.getElementById('auth-screen').classList.remove('hidden');
}

// كل اللي بيحصل بعد ما نتأكد إن فيه مستخدم
let enterAppPromise = null;
function enterApp() {
    if (enterAppPromise) return enterAppPromise;
    enterAppPromise = enterAppRun().finally(() => { enterAppPromise = null; });
    return enterAppPromise;
}

async function enterAppRun() {
    showApp();
    try {
        await loadExerciseCatalogue();
        renderExerciseCarousel('all', true);
        await Promise.all([loadProfile(), loadFeed(), loadChallenges()]);
        if (currentSelectedExerciseId) await loadLeaderboard(currentSelectedExerciseId);
        loadSuggestions();
        setupAvatarCropEvents();
        startBell();
        startDmBadge();
        startPresence();
    } catch (err) {
        console.error('Load Error:', err);
        showToast('فيه مشكلة في تحميل البيانات: ' + err.message, 'error');
    }
}

// ==========================================
// 4. نظام تسجيل الدخول (Auth)
// ==========================================
function toggleAuthMode(e) {
    e.preventDefault();
    isLoginMode = !isLoginMode;

    const title = document.getElementById('auth-title');
    const submitBtn = document.getElementById('auth-submit-btn');
    const switchMsg = document.getElementById('auth-switch-msg');
    const switchLink = document.getElementById('auth-switch-link');
    const signupFields = document.getElementById('signup-fields');

    if (isLoginMode) {
        title.innerText = 'أهلا بعودتك';
        submitBtn.innerText = 'دخول';
        switchMsg.innerText = 'ليس لديك حساب؟';
        switchLink.innerText = 'إنشاء حساب جديد';
        signupFields.style.display = 'none';
        const fl = document.getElementById('forgot-pass-row');
        if (fl) fl.style.display = '';
    } else {
        const fl = document.getElementById('forgot-pass-row');
        if (fl) fl.style.display = 'none';
        title.innerText = 'إنشاء حساب جديد';
        submitBtn.innerText = 'تسجيل';
        switchMsg.innerText = 'لديك حساب بالفعل؟';
        switchLink.innerText = 'تسجيل الدخول';
        signupFields.style.display = 'block';
    }
}

async function handleForgotPassword(e) {
    if (e) e.preventDefault();
    if (window.location.protocol === 'file:') {
        showToast('افتح الصفحة من لينك (https) مش من ملف على الموبايل', 'error');
        return;
    }
    const email = document.getElementById('auth-email').value.trim();
    if (!email) {
        showToast('اكتب إيميلك فوق الأول وبعدين دوس "نسيت كلمة المرور"', 'info');
        return;
    }
    try {
        const { error } = await supabaseClient.auth.resetPasswordForEmail(email, { redirectTo: appReturnUrl() });
        if (error) throw error;
        showToast('لو الإيميل ده مسجل، هيوصلك لينك تغيير كلمة المرور. شوف الـSpam كمان.', 'info');
    } catch (err) {
        console.error('Reset Error:', err);
        showToast('المشكلة: ' + err.message, 'error');
    }
}

function openResetModal() {
    const m = document.getElementById('reset-password-modal');
    if (m) m.classList.remove('hidden');
    liftrBackPush('reset', cancelPasswordReset);
}

async function cancelPasswordReset() {
    recoveryMode = false;
    document.getElementById('reset-password-modal').classList.add('hidden');
    liftrBackPop('reset');
    history.replaceState(null, '', appReturnUrl());
    await supabaseClient.auth.signOut();
    showAuth();
}

async function saveNewPassword(e) {
    e.preventDefault();
    const p1 = document.getElementById('reset-new-password').value;
    const p2 = document.getElementById('reset-new-password2').value;
    if (p1.length < 6) { showToast('كلمة المرور لازم تكون 6 حروف على الأقل', 'error'); return; }
    if (p1 !== p2) { showToast('كلمتين المرور مش زي بعض', 'error'); return; }
    const btn = document.getElementById('reset-save-btn');
    btn.disabled = true;
    try {
        const { data, error } = await supabaseClient.auth.updateUser({ password: p1 });
        if (error) throw error;
        recoveryMode = false;
        document.getElementById('reset-password-modal').classList.add('hidden');
        liftrBackPop('reset');
        document.getElementById('reset-new-password').value = '';
        document.getElementById('reset-new-password2').value = '';
        history.replaceState(null, '', appReturnUrl());
        currentUser = data.user;
        await enterApp();
        showToast('تم تغيير كلمة المرور ✅');
    } catch (err) {
        console.error('Update Password Error:', err);
        showToast('المشكلة: ' + err.message, 'error');
    } finally {
        btn.disabled = false;
    }
}

async function handleAuthSubmit(e) {
    e.preventDefault();

    const email = document.getElementById('auth-email').value.trim();
    const password = document.getElementById('auth-password').value;
    const nameInput = document.getElementById('auth-name');
    const gymInput = document.getElementById('auth-gym');

    // الاسم اللي في الفورم بقى هو اللي بيتحفظ (مش email.split)
    const fullName = nameInput ? nameInput.value.trim() : '';
    const gymName = gymInput ? gymInput.value.trim() : '';

    const btn = document.getElementById('auth-submit-btn');
    btn.innerText = 'جاري التحميل...';
    btn.disabled = true;

    try {
        if (isLoginMode) {
            const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;

            currentUser = data.user;
            await enterApp();
            showToast('أهلاً بك مجدداً! 🔥');
        } else {
            // الاسم والجيم بيتبعتوا مع التسجيل، والتريجر بيعمل البروفايل بيهم
            const { data, error } = await supabaseClient.auth.signUp({
                email,
                password,
                options: {
                    emailRedirectTo: window.location.protocol === 'file:' ? undefined : appReturnUrl(),
                    data: {
                        full_name: fullName || email.split('@')[0],
                        gym_name: gymName || null
                    }
                }
            });
            if (error) throw error;

            if (!data.session) {
                showToast('تم إنشاء الحساب! افتح إيميلك وأكد الحساب وبعدها سجل دخول.', 'info');
                return;
            }

            currentUser = data.user;
            await enterApp();
            showToast('تم إنشاء الحساب بنجاح! 🚀');
        }
    } catch (error) {
        showToast('المشكلة: ' + error.message, 'error');
        console.error(error);
    } finally {
        btn.innerText = isLoginMode ? 'دخول' : 'تسجيل';
        btn.disabled = false;
    }
}

// الرابط اللي جوجل يرجّعك عليه بعد الدخول (من غير ? أو #)
function appReturnUrl() {
    return window.location.origin + window.location.pathname;
}

async function handleGoogleLogin() {
    if (window.location.protocol === 'file:') {
        showToast('افتح الصفحة من لينك (http أو https) مش من ملف على الموبايل', 'error');
        return;
    }
    try {
        const { error } = await supabaseClient.auth.signInWithOAuth({
            provider: 'google',
            options: { redirectTo: appReturnUrl(), queryParams: { prompt: 'select_account' } }
        });
        if (error) throw error;
    } catch (error) {
        console.error('Google Error:', error);
        showToast('مشكلة جوجل: ' + error.message, 'error');
    }
}

async function handleLogout() {
    try {
        await supabaseClient.auth.signOut();
    } catch (err) {
        console.error(err);
    }
    stopBell();
    stopDmBadge();
    closeMessages();
    closeSettings();
    stopPresence();
    currentUser = null;
    exercisesCache = [];
    currentSelectedExerciseId = null;
    showAuth();
    showToast('تم تسجيل الخروج', 'info');
}

// ==========================================
// 5. التنقل بين الصفحات (Tabs)
// ==========================================
function switchTab(navId, tabId) {
    const tabs = ['tab-leaderboard', 'tab-feed', 'tab-record', 'tab-challenges', 'tab-profile', 'tab-admin'];
    // اتجاه الانتقال حسب ترتيب الشريط السفلي
    let prevId = null;
    tabs.forEach(id => {
        const el = document.getElementById(id);
        if (el && !el.classList.contains('hidden')) prevId = id;
    });
    const prevIdx = tabs.indexOf(prevId);
    const nextIdx = tabs.indexOf(tabId);
    if (prevId === 'tab-admin' && tabId !== 'tab-admin') liftrBackPop('admin');
    tabs.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.remove('slide-from-left', 'slide-from-right');
    });
    tabs.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });

    document.querySelectorAll('.nav-link').forEach(item => item.classList.remove('active'));

    if (tabId === 'tab-record' && prStep === 5) resetPrWizard();
    const targetTab = document.getElementById(tabId);
    if (targetTab) {
        targetTab.classList.remove('hidden');
        if (prevId && prevId !== tabId && prevIdx !== -1 && nextIdx !== -1 && tabId !== 'tab-admin' && prevId !== 'tab-admin') {
            targetTab.classList.add(nextIdx > prevIdx ? 'slide-from-left' : 'slide-from-right');
        }
    }

    const targetNav = document.getElementById(navId);
    if (targetNav) targetNav.classList.add('active');
    closeMessages();
    closeSettings();
}


// ==========================================
// 6. كتالوج التمارين (من الداتابيز)
// ==========================================
async function loadExerciseCatalogue() {
    let { data, error } = await supabaseClient
        .from('exercises')
        .select('id, name, muscle_group, muscle_part, sort_order')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

    if (error) {
        // عمود muscle_part لسه متضافش: نكمّل بالأعمدة العادية
        ({ data, error } = await supabaseClient
            .from('exercises')
            .select('id, name, muscle_group, sort_order')
            .order('sort_order', { ascending: true })
            .order('name', { ascending: true }));
    }
    if (error) throw error;

    exercisesCache = data || [];

    // قائمة الاختيار في فورم تسجيل الرقم — نفس مصدر الشرائح
    const select = document.getElementById('pr-exercise-select');
    if (select) {
        if (exercisesCache.length === 0) {
            select.innerHTML = '<option value="">مفيش تمارين — شغّل seed.sql</option>';
        } else {
            select.innerHTML = exercisesCache
                .map(ex => `<option value="${escapeHtml(ex.id)}">${escapeHtml(ex.name)}</option>`)
                .join('');
            select.insertAdjacentHTML('afterbegin', '<option value="">اختار التمرين</option>');
            select.value = '';
        }
    }
    buildPrExerciseGrid();

    if (!currentSelectedExerciseId && exercisesCache.length > 0) {
        currentSelectedExerciseId = exercisesCache[0].id;
    }
}

function filterMuscleGroup(chipEl, category) {
    document.querySelectorAll('.chip-item').forEach(c => c.classList.remove('active'));
    chipEl.classList.add('active');
    renderExerciseCarousel(category);
}

function renderExerciseCarousel(category, skipLoad) {
    const container = document.getElementById('exercises-carousel-container');
    if (!container) return;

    container.innerHTML = '';

    const visible = exercisesCache.filter(
        ex => category === 'all' || ex.muscle_group === category
    );

    if (visible.length === 0) {
        const note = document.createElement('span');
        note.style.cssText = 'font-size:12px; color:var(--text-sub); padding:8px 4px;';
        note.textContent = 'مفيش تمارين في المجموعة دي.';
        container.appendChild(note);
        return;
    }

    // لو التمرين المختار مش في المجموعة الحالية، نختار أول واحد فيها
    if (!visible.some(ex => ex.id === currentSelectedExerciseId)) {
        currentSelectedExerciseId = visible[0].id;
    }

    visible.forEach(ex => {
        const btn = document.createElement('button');
        btn.className = `ex-pill ${ex.id === currentSelectedExerciseId ? 'active' : ''}`;
        btn.innerText = ex.name;
        btn.onclick = () => selectExercisePill(btn, ex.id);
        container.appendChild(btn);
    });

    if (currentSelectedExerciseId && !skipLoad) {
        loadLeaderboard(currentSelectedExerciseId);
    }
}

function selectExercisePill(pillEl, exerciseId) {
    document.querySelectorAll('.ex-pill').forEach(p => p.classList.remove('active'));
    pillEl.classList.add('active');
    currentSelectedExerciseId = exerciseId;
    loadLeaderboard(exerciseId);
}


// ==========================================
// 7. الليدربورد (من الداتابيز)
// ==========================================
// ==========================================
// تصميم LIFTR الجديد: أيقونات، فئات الوزن، الـ Big 3
// ==========================================
const ICON_PATHS = {
    trophy: '<path d="M8 21h8M12 17v4"/><path d="M7 4h10v5a5 5 0 0 1-10 0V4z"/><path d="M17 5h3v2a3 3 0 0 1-3 3M7 5H4v2a3 3 0 0 0 3 3"/>',
    heart: '<path d="M20.8 5.6a5.2 5.2 0 0 0-7.4 0L12 7l-1.4-1.4a5.2 5.2 0 0 0-7.4 7.4L12 21.6l8.8-8.6a5.2 5.2 0 0 0 0-7.4z"/>',
    share: '<path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><path d="M16 6l-4-4-4 4M12 2v13"/>',
    play: '<path d="M8 5l11 7-11 7V5z"/>',
    pin: '<path d="M12 21s7-5.5 7-11a7 7 0 0 0-14 0c0 5.5 7 11 7 11z"/><circle cx="12" cy="10" r="2.5"/>',
    crown: '<path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>',
    medal: '<circle cx="12" cy="15" r="5"/><path d="M8.5 3h7l-2 6.5M8.5 3l2 6.5"/>',
    users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6"/><path d="M16 4.6a3.5 3.5 0 0 1 0 6.8M18 14.3c2 .7 3.5 2.6 3.5 5.7"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5"/>',
    dumbbell: '<path d="M6.5 6.5v11M17.5 6.5v11M3.5 9v6M20.5 9v6M6.5 12h11"/>',
    chart: '<path d="M4 20V4M4 20h16"/><path d="M8 15l4-4 3 3 5-6"/>',
    arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
    arrowRight: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3"/>'
};

function icon(name, size = 18, fill = 'none') {
    return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="${fill}" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICON_PATHS[name] || ''}</svg>`;
}

// فئات الوزن (محسوبة من وزن الجسم اللي في البروفايل)
const WEIGHT_CLASSES = [
    [60, 'تحت 60 كجم'], [70, '60 - 70 كجم'], [80, '70 - 80 كجم'],
    [90, '80 - 90 كجم'], [100, '90 - 100 كجم'], [Infinity, 'فوق 100 كجم']
];
function weightClassOf(w) {
    const n = Number(w);
    if (!Number.isFinite(n) || n <= 0) return null;
    const i = WEIGHT_CLASSES.findIndex(c => n < c[0]);
    return { index: i, label: WEIGHT_CLASSES[i][1] };
}

const BIG3 = [
    { key: 'bench', en: 'Bench Press', ar: 'بنش', re: /bench press|بنش فلات/i },
    { key: 'squat', en: 'Squat', ar: 'اسكوات', re: /squat|اسكوات/i },
    { key: 'deadlift', en: 'Deadlift', ar: 'ديدليفت', re: /deadlift|ديدليفت/i }
];
function big3List() {
    return BIG3.map(l => {
        const ex = exercisesCache.find(e => l.re.test(e.name));
        return Object.assign({}, l, { id: ex ? ex.id : null });
    });
}
function normText(s) { return String(s || '').trim().toLowerCase(); }
function fmtKg(n) {
    const v = Number(n);
    return Number.isInteger(v) ? String(v) : v.toFixed(1);
}
function skeletonRows(n) {
    return Array.from({ length: n }).map(() => '<div class="skeleton sk-row"></div>').join('');
}

// ==========================================
// الترتيب: الفلاتر + بطاقة ترتيبك + المنصة + القايمة
// ==========================================
let lbScope = 'all';
let lbData = [];

function setLbScope(btn, scope) {
    document.querySelectorAll('#lb-scope .seg-btn').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    lbScope = scope;
    renderLeaderboard();
}

async function loadLeaderboard(exerciseId) {
    const listContainer = document.getElementById('leaderboard-list-container');
    const podiumContainer = document.getElementById('podium-section');
    const hero = document.getElementById('lb-hero');
    if (!listContainer || !podiumContainer) return;

    podiumContainer.innerHTML = '';
    if (hero) hero.innerHTML = '<div class="skeleton sk-hero"></div>';
    listContainer.innerHTML = skeletonRows(4);

    try {
        const { data, error } = await supabaseClient
            .from('records')
            .select('id,user_id,weight_kg,reps,created_at,profiles!records_user_id_fkey(full_name, is_verified,gym_name,avatar_url,body_weight)')
            .eq('exercise_id', exerciseId)
            .eq('verification_status', 'approved')
            .order('weight_kg', { ascending: false })
            .order('reps', { ascending: false })
            .limit(200);

        if (error) throw error;

        // أحسن رقم لكل عضو (مش كل سجلاته)
        const best = [];
        const seen = new Set();
        (data || []).forEach(row => {
            if (seen.has(row.user_id)) return;
            seen.add(row.user_id);
            best.push(row);
        });
        lbData = best;
        renderLeaderboard();
    } catch (err) {
        console.error('Leaderboard Error:', err);
        podiumContainer.innerHTML = '';
        if (hero) hero.innerHTML = '';
        listContainer.innerHTML = `<div class="empty-state"><h3>مش قادر أجيب الترتيب</h3><p>${escapeHtml(err.message)}</p></div>`;
    }
}

function renderLeaderboard() {
    const listContainer = document.getElementById('leaderboard-list-container');
    const podiumContainer = document.getElementById('podium-section');
    const hero = document.getElementById('lb-hero');
    if (!listContainer || !podiumContainer || !hero) return;

    const meId = currentUser ? currentUser.id : null;
    const myGym = normText(userProfile && userProfile.gym_name);
    const myClass = weightClassOf(userProfile && userProfile.body_weight);

    let rows = lbData;
    let scopeNote = '';
    let blocked = '';

    if (lbScope === 'gym') {
        if (!myGym) blocked = 'ضيف اسم جيمك من "تعديل البروفايل" عشان نعرض ترتيب جيمك.';
        else {
            rows = lbData.filter(r => normText(r.profiles && r.profiles.gym_name) === myGym);
            scopeNote = ' في جيمك';
        }
    } else if (lbScope === 'weight') {
        if (!myClass) blocked = 'ضيف وزن جسمك من "تعديل البروفايل" عشان نعرض ترتيب فئتك.';
        else {
            rows = lbData.filter(r => {
                const c = weightClassOf(r.profiles && r.profiles.body_weight);
                return c && c.index === myClass.index;
            });
            scopeNote = ' في فئتك (' + myClass.label + ')';
        }
    }

    if (blocked) {
        hero.innerHTML = '';
        podiumContainer.innerHTML = '';
        listContainer.innerHTML = `<div class="empty-state">${icon('target', 32)}<h3>محتاج بيانات ناقصة</h3><p>${blocked}</p></div>`;
        return;
    }

    if (rows.length === 0) {
        hero.innerHTML = `
            <div class="hero-card hero-empty">
                <div class="hero-eyebrow">ترتيبك</div>
                <div class="hero-empty-title">مفيش أرقام معتمدة هنا لسه</div>
                <button class="btn-primary-block" onclick="switchTab('nav-rank', 'tab-record')">سجّل رقمك الأول</button>
            </div>`;
        podiumContainer.innerHTML = '';
        listContainer.innerHTML = '';
        return;
    }

    // ===== بطاقة ترتيبك =====
    const myIndex = rows.findIndex(r => r.user_id === meId);
    const nameOf = r => escapeHtml((r.profiles && r.profiles.full_name) || 'عضو');
    if (myIndex === -1) {
        hero.innerHTML = `
            <div class="hero-card">
                <div class="hero-eyebrow">ترتيبك</div>
                <div class="hero-empty-title">لسه مش في الترتيب${scopeNote}</div>
                <p class="hero-hint">أقوى لاعب دلوقتي: ${nameOf(rows[0])} بـ ${fmtKg(rows[0].weight_kg)} كجم</p>
                <button class="btn-primary-block" onclick="switchTab('nav-rank', 'tab-record')">سجّل رقمك</button>
            </div>`;
    } else if (myIndex === 0) {
        const second = rows[1];
        const lead = second ? Number(rows[0].weight_kg) - Number(second.weight_kg) : 0;
        hero.innerHTML = `
            <div class="hero-card">
                <div class="hero-top">
                    <div>
                        <div class="hero-eyebrow">ترتيبك${scopeNote}</div>
                        <div class="hero-rank"><span class="hero-hash">#</span>1</div>
                    </div>
                    <div class="hero-of">من ${rows.length} لاعب</div>
                </div>
                ${second ? `
                <div class="hero-tiles">
                    <div class="hero-tile"><span class="t-lbl">أقرب منافس</span><b>${nameOf(second)}</b><span class="t-sub">${fmtKg(second.weight_kg)} كجم</span></div>
                    <div class="hero-tile"><span class="t-lbl">تقدمك عليه</span><b class="pos">+${fmtKg(lead)} كجم</b><span class="t-sub">رقمك ${fmtKg(rows[0].weight_kg)}</span></div>
                </div>` : '<p class="hero-hint">إنت الوحيد هنا لحد دلوقتي. حافظ على مكانك.</p>'}
            </div>`;
    } else {
        const me = rows[myIndex];
        const above = rows[myIndex - 1];
        const gap = Number(above.weight_kg) - Number(me.weight_kg);
        const pct = Math.max(6, Math.min(100, Math.round((Number(me.weight_kg) / Number(above.weight_kg)) * 100)));
        hero.innerHTML = `
            <div class="hero-card">
                <div class="hero-top">
                    <div>
                        <div class="hero-eyebrow">ترتيبك${scopeNote}</div>
                        <div class="hero-rank"><span class="hero-hash">#</span>${myIndex + 1}</div>
                    </div>
                    <div class="hero-of">من ${rows.length} لاعب</div>
                </div>
                <div class="hero-tiles">
                    <div class="hero-tile"><span class="t-lbl">اللي قدامك</span><b>${nameOf(above)}</b><span class="t-sub">${fmtKg(above.weight_kg)} كجم</span></div>
                    <div class="hero-tile"><span class="t-lbl">المطلوب لتسبقه</span><b class="accent">${gap > 0 ? '+' + fmtKg(gap) + ' كجم' : 'زوّد تكرار'}</b><span class="t-sub">رقمك ${fmtKg(me.weight_kg)}</span></div>
                </div>
                <div class="hero-progress" aria-hidden="true"><div style="width:${pct}%"></div></div>
            </div>`;
    }

    // ===== المنصة: 2 - 1 - 3 =====
    const top3 = rows.slice(0, 3);
    const order = [1, 0, 2].filter(i => top3[i]);
    podiumContainer.innerHTML = order.map(i => {
        const row = top3[i];
        const profile = row.profiles || {};
        const rank = i + 1;
        return `
            <div class="podium-card rank-${rank}" onclick="openUserProfile('${escapeHtml(row.user_id)}')">
                ${rank === 1 ? `<span class="podium-crown">${icon('crown', 18, 'currentColor')}</span>` : ''}
                <div class="podium-avatar">${avatarInner(profile.avatar_url, profile.full_name)}</div>
                <div class="podium-name">${escapeHtml(profile.full_name || 'عضو')}${vBadge(profile)}</div>
                <div class="podium-score">${fmtKg(row.weight_kg)}<span class="podium-kg">kg</span></div>
                <div class="podium-unit">${escapeHtml(row.reps)} تكرار</div>
                <div class="podium-place">${rank}</div>
            </div>`;
    }).join('');

    // ===== باقي القايمة =====
    const rest = rows.slice(3);
    listContainer.innerHTML = rest.map((row, index) => {
        const profile = row.profiles || {};
        const rank = index + 4;
        const isMe = row.user_id === meId;
        return `
            <div class="lb-row clickable ${isMe ? 'user-me' : ''}" onclick="openUserProfile('${escapeHtml(row.user_id)}')">
                <div class="lb-rank">${rank}</div>
                <div class="mini-avatar">${avatarInner(profile.avatar_url, profile.full_name)}</div>
                <div class="user-meta">
                    <h4>${escapeHtml(profile.full_name || 'عضو')}${vBadge(profile)}${isMe ? '<span class="me-chip">إنت</span>' : ''}</h4>
                    <p>${escapeHtml(profile.gym_name || 'بدون جيم')} • ${escapeHtml(row.reps)} تكرار</p>
                </div>
                <div class="weight-display">${fmtKg(row.weight_kg)}<span class="unit">kg</span></div>
            </div>`;
    }).join('');
}


// ==========================================
// 8. البروفايل الشخصي (من وإلى الداتابيز)
// ==========================================
// ==========================================
// فاتح دلوقتي + آخر ظهور
// ==========================================
let presenceAvailable = true;
let presenceTimer = null;
const PRESENCE_ONLINE_MS = 2 * 60 * 1000;

function presCols() { return presenceAvailable ? ', last_seen_at' : ''; }

function presenceHtml(p) {
    if (!presenceAvailable || !p || !p.last_seen_at) return '';
    const age = Date.now() - new Date(p.last_seen_at).getTime();
    if (age < PRESENCE_ONLINE_MS) {
        return '<span style="color:#2ecc71;font-weight:700;"><i style="display:inline-block;width:8px;height:8px;border-radius:50%;background:#2ecc71;margin-inline-end:5px;"></i>فاتح دلوقتي</span>';
    }
    return '<span style="opacity:.75;">آخر ظهور ' + escapeHtml(timeAgo(p.last_seen_at)) + '</span>';
}

async function presenceBeat() {
    if (!presenceAvailable || !currentUser || !userProfile || userProfile.hide_activity) return;
    try {
        const { error } = await supabaseClient.from('profiles')
            .update({ last_seen_at: new Date().toISOString() })
            .eq('id', currentUser.id);
        if (error) throw error;
    } catch (err) {
        console.error('Presence Error:', err);
        presenceAvailable = false;
        stopPresence();
    }
}

function startPresence() {
    stopPresence();
    if (!presenceAvailable) return;
    presenceBeat();
    presenceTimer = setInterval(() => { if (!document.hidden) presenceBeat(); }, 60000);
}

function stopPresence() {
    if (presenceTimer) clearInterval(presenceTimer);
    presenceTimer = null;
}

document.addEventListener('visibilitychange', () => { presenceBeat(); });

async function loadProfile() {
    const baseCols = 'id, full_name, is_verified, gym_name, bio, body_weight, height, training_experience, avatar_url, role';
    let profRes = await supabaseClient
        .from('profiles')
        .select(baseCols + (presenceAvailable ? ', hide_activity, last_seen_at' : ''))
        .eq('id', currentUser.id)
        .maybeSingle();
    if (profRes.error && presenceAvailable) {
        // أعمدة "فاتح دلوقتي" لسه متضافتش في الداتابيز: نكمل من غيرها
        presenceAvailable = false;
        profRes = await supabaseClient.from('profiles').select(baseCols).eq('id', currentUser.id).maybeSingle();
    }
    const { data, error } = profRes;

    if (error) throw error;

    if (!data) {
        // مفيش صف؟ (مثلاً حساب قديم قبل التريجر) بنعمله، ولو فشل بنقول
        const fallbackName =
            (currentUser.user_metadata && (currentUser.user_metadata.full_name || currentUser.user_metadata.name)) ||
            (currentUser.email || 'عضو').split('@')[0];

        const { data: created, error: createError } = await supabaseClient
            .from('profiles')
            .insert({ id: currentUser.id, full_name: fallbackName })
            .select()
            .single();

        if (createError) {
            console.error('Profile Create Error:', createError);
            throw new Error('مش قادر أعمل البروفايل: ' + createError.message);
        }
        userProfile = created;
    } else {
        userProfile = data;
    }

    updateProfileUI();
    await loadProfileStats();
    await loadAthleteSections('athlete-sections', currentUser.id, userProfile, true);
}

async function loadProfileStats() {
    try {
        const [followersRes, followingRes, verifiedRes] = await Promise.all([
            supabaseClient
                .from('follows')
                .select('*', { count: 'exact', head: true })
                .eq('following_id', currentUser.id)
                .eq('status', 'accepted'),
            supabaseClient
                .from('follows')
                .select('*', { count: 'exact', head: true })
                .eq('follower_id', currentUser.id)
                .eq('status', 'accepted'),
            supabaseClient
                .from('records')
                .select('*', { count: 'exact', head: true })
                .eq('user_id', currentUser.id)
                .eq('verification_status', 'approved')
        ]);

        const setText = (id, value) => {
            const el = document.getElementById(id);
            if (el) el.innerText = value;
        };

        setText('followers-val', followersRes.count || 0);
        setText('following-val', followingRes.count || 0);
        setText('profile-records-count', verifiedRes.count || 0);
    } catch (err) {
        console.error('Stats Error:', err);
    }
}

const EXP_LEVEL = { beginner: 1, intermediate: 2, advanced: 3 };
function physTilesHtml(p) {
    const ic = path => `<svg class="ic" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
    const num = (v, unit) => v ? `<div class="pv">${escapeHtml(v)}<small>${unit}</small></div>` : '<div class="pv none">—</div>';
    const lvl = EXP_LEVEL[p && p.training_experience] || 0;
    const expLabel = EXPERIENCE_LABELS[p && p.training_experience];
    return `
        <div class="phys">${ic('<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M9 10a3 3 0 0 1 6 0M12 10l2-2"/>')}${num(p && p.body_weight, 'kg')}<div class="pl">وزن الجسم</div></div>
        <div class="phys">${ic('<path d="M4 17L17 4l3 3L7 20z"/><path d="M8 13l2 2M11 10l2 2M14 7l2 2"/>')}${num(p && p.height, 'cm')}<div class="pl">الطول</div></div>
        <div class="phys">${ic('<path d="M13 2L4 14h7l-1 8 9-12h-7l1-8z"/>')}${expLabel ? `<div class="pv txt">${expLabel}</div>` : '<div class="pv none">—</div>'}<div class="exp-seg"><i class="${lvl >= 1 ? 'on' : ''}"></i><i class="${lvl >= 2 ? 'on' : ''}"></i><i class="${lvl >= 3 ? 'on' : ''}"></i></div><div class="pl">خبرة التمرين</div></div>`;
}

// تكبير صورة البروفايل (دايرة) بالضغط عليها
function openAvatarLightbox(src) {
    const box = document.getElementById('avatar-lightbox');
    const img = document.getElementById('avatar-lightbox-img');
    if (!box || !img || !src) return;
    img.src = src;
    box.classList.remove('hidden');
    liftrBackPush('lightbox', closeAvatarLightbox);
}
function closeAvatarLightbox() {
    const box = document.getElementById('avatar-lightbox');
    if (box) box.classList.add('hidden');
    liftrBackPop('lightbox');
}
document.addEventListener('click', e => {
    const img = e.target && e.target.closest ? e.target.closest('#tab-profile .profile-avatar-lg img, #user-profile-body .profile-avatar-lg img') : null;
    if (img && img.getAttribute('src')) openAvatarLightbox(img.getAttribute('src'));
});
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAvatarLightbox(); });

function updateProfileUI() {
    if (!currentUser) return;

    const name = userProfile.full_name || (currentUser.email || 'عضو').split('@')[0];

    document.getElementById('profile-name-text').innerHTML =
        `${escapeHtml(name)}${vBadge(userProfile)}`;
    document.getElementById('profile-avatar-char').innerHTML = avatarInner(userProfile.avatar_url, name);

    document.getElementById('app-header-gym').innerText = userProfile.gym_name || 'جيمك';
    const gymEl = document.getElementById('user-gym-name');
    gymEl.innerHTML = `${icon('pin', 17)}<span>${escapeHtml(userProfile.gym_name || 'لم يتم تحديد الجيم')}</span>`;
    gymEl.classList.toggle('empty', !userProfile.gym_name);
    document.getElementById('user-bio-text').innerText = userProfile.bio || 'لا يوجد بايو';

    const physGrid = document.getElementById('phys-grid');
    if (physGrid) physGrid.innerHTML = physTilesHtml(userProfile);
    updateAdminUI();
}

function openEditProfileModal() {
    document.getElementById('edit-name-input').value = userProfile.full_name || '';
    document.getElementById('edit-gym-input').value = userProfile.gym_name || '';
    document.getElementById('edit-bio-input').value = userProfile.bio || '';
    document.getElementById('edit-weight-input').value =
        userProfile.body_weight === null ? '' : userProfile.body_weight;
    document.getElementById('edit-height-input').value =
        userProfile.height === null ? '' : userProfile.height;

    const expSelect = document.getElementById('edit-exp-select');
    if (expSelect) expSelect.value = userProfile.training_experience || '';

    const hideBox = document.getElementById('edit-hide-activity');
    if (hideBox) {
        hideBox.checked = !!userProfile.hide_activity;
        const row = document.getElementById('hide-activity-row');
        if (row) row.style.display = presenceAvailable ? '' : 'none';
    }

    document.getElementById('edit-profile-modal').classList.remove('hidden');
    liftrBackPush('edit-profile', closeEditProfileModal);
}

function closeEditProfileModal() {
    document.getElementById('edit-profile-modal').classList.add('hidden');
    liftrBackPop('edit-profile');
}

async function saveProfileChanges(e) {
    e.preventDefault();

    const nameValue = document.getElementById('edit-name-input').value.trim();
    const gymValue = document.getElementById('edit-gym-input').value.trim();
    const bioValue = document.getElementById('edit-bio-input').value.trim();
    const weightRaw = document.getElementById('edit-weight-input').value.trim();
    const heightRaw = document.getElementById('edit-height-input').value.trim();
    const expSelect = document.getElementById('edit-exp-select');
    const expValue = expSelect ? expSelect.value : '';
    const hideBox = document.getElementById('edit-hide-activity');
    const hideValue = hideBox ? hideBox.checked : false;

    if (nameValue.length < 2) {
        showToast('الاسم قصير أوي', 'error');
        return;
    }

    const weight = weightRaw === '' ? null : parseFloat(weightRaw);
    const height = heightRaw === '' ? null : parseFloat(heightRaw);

    if (weightRaw !== '' && (!Number.isFinite(weight) || weight <= 0 || weight > 400)) {
        showToast('الوزن لازم يكون رقم بين 1 و 400', 'error');
        return;
    }
    if (heightRaw !== '' && (!Number.isFinite(height) || height <= 0 || height > 260)) {
        showToast('الطول لازم يكون رقم بين 1 و 260', 'error');
        return;
    }

    const btn = e.target.querySelector('button[type="submit"]');
    if (btn) {
        btn.disabled = true;
        btn.innerText = 'بيتحفظ...';
    }

    try {
        // هنا بنكتب في الداتابيز فعلاً (مش في الذاكرة بس)
        const { data, error } = await supabaseClient
            .from('profiles')
            .update(Object.assign({
                full_name: nameValue,
                gym_name: gymValue || null,
                bio: bioValue || null,
                body_weight: weight,
                height: height,
                training_experience: expValue || null
            }, presenceAvailable ? {
                hide_activity: hideValue,
                last_seen_at: hideValue ? null : new Date().toISOString()
            } : {}))
            .eq('id', currentUser.id)
            .select()
            .single();

        if (error) throw error;

        userProfile = data;
        updateProfileUI();
        closeEditProfileModal();
        showToast('تم حفظ التغييرات! 🔥');
    } catch (error) {
        console.error('Profile Save Error:', error);
        showToast('مش قادر أحفظ: ' + error.message, 'error');
    } finally {
        if (btn) {
            btn.disabled = false;
            btn.innerText = 'حفظ التغييرات';
        }
    }
}

async function renderProfilePRs() {
    const container = document.getElementById('profile-pr-list');
    if (!container) return;

    try {
        const { data, error } = await supabaseClient
            .from('records')
            .select('id,weight_kg,reps,verification_status,created_at,exercises!records_exercise_id_fkey(name)')
            .eq('user_id', currentUser.id)
            .order('created_at', { ascending: false })
            .limit(20);

        if (error) throw error;

        if (!data || data.length === 0) {
            container.innerHTML = `<div style="text-align:center; padding:20px; color:var(--text-sub); font-size:13px; background: var(--bg-card); border: 1px dashed var(--border); border-radius: 12px;">لا توجد أرقام قياسية موثقة لك بعد.</div>`;
            return;
        }

        const statusLabel = {
            approved: { text: 'معتمد', cls: 'ok' },
            pending: { text: 'قيد المراجعة', cls: 'wait' },
            rejected: { text: 'مرفوض', cls: 'no' }
        };

        container.innerHTML = data
            .map(row => {
                const status = statusLabel[row.verification_status] || statusLabel.pending;
                const exerciseName = row.exercises ? row.exercises.name : 'تمرين';
                return `
                    <div class="list-card" style="margin-bottom:10px;">
                        <div class="list-left">
                            <div class="user-meta">
                                <h4>
                                    ${escapeHtml(exerciseName)}
                                    <span class="rec-status ${status.cls}">${status.text}</span>
                                </h4>
                                <p>${escapeHtml(row.reps)} تكرار • ${escapeHtml(timeAgo(row.created_at))}</p>
                            </div>
                        </div>
                        <div class="weight-display">${escapeHtml(row.weight_kg)} <span class="unit">KG</span></div>
                    </div>`;
            })
            .join('');
    } catch (err) {
        console.error('Profile PRs Error:', err);
        container.innerHTML = `<div style="text-align:center; padding:20px; color:var(--text-sub); font-size:13px;">مش قادر أجيب أرقامك: ${escapeHtml(err.message)}</div>`;
    }
}

// ==========================================
// 9. الفيد (آخر الأرقام المسجلة)
// ==========================================
// ==========================================
// الفيد: كروت إنجازات + لايك + مشاركة
// ==========================================
let likesAvailable = true;
let feedCache = {};

async function fetchLikes(ids) {
    const out = {};
    if (!likesAvailable || ids.length === 0) return out;
    try {
        const { data, error } = await supabaseClient
            .from('post_likes')
            .select('record_id,user_id')
            .in('record_id', ids);
        if (error) throw error;
        (data || []).forEach(l => {
            if (!out[l.record_id]) out[l.record_id] = { count: 0, mine: false };
            out[l.record_id].count++;
            if (currentUser && l.user_id === currentUser.id) out[l.record_id].mine = true;
        });
    } catch (err) {
        // جدول اللايكات لسه متعملش: بنخفي اللايك بدل ما نوقف الفيد
        likesAvailable = false;
    }
    return out;
}

const STATUS_LABEL = {
    approved: { text: 'معتمد', cls: 'ok' },
    pending: { text: 'قيد المراجعة', cls: 'wait' },
    rejected: { text: 'مرفوض', cls: 'no' }
};

function achievementCardHtml(row, likes, opts) {
    const profile = row.profiles || {};
    const exerciseName = row.exercises ? row.exercises.name : 'تمرين';
    const status = STATUS_LABEL[row.verification_status] || STATUS_LABEL.pending;
    const videoUrl = safeUrl(row.video_url);
    const like = likes[row.id] || { count: 0, mine: false };
    const compact = opts && opts.compact;

    const header = compact ? '' : `
        <div class="feed-head">
            <div class="author-avatar clickable" onclick="openUserProfile('${escapeHtml(row.user_id)}')">${avatarInner(profile.avatar_url, profile.full_name)}</div>
            <div class="feed-who">
                <h4 class="author-name">${escapeHtml(profile.full_name || 'عضو')}${vBadge(profile)}</h4>
                <p class="post-time">${escapeHtml(profile.gym_name || 'بدون جيم')} · ${escapeHtml(timeAgo(row.created_at))}</p>
            </div>
            <span class="rec-status ${status.cls}">${status.text}</span>
        </div>`;

    const video = videoUrl ? `
        <a class="feed-video" href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener noreferrer">
            <span class="feed-play">${icon('play', 22, 'currentColor')}</span>
            <span class="feed-video-text">شاهد فيديو الإثبات</span>
        </a>` : '';

    const actions = `
        <div class="feed-actions">
            ${likesAvailable ? `<button class="act-btn ${like.mine ? 'liked' : ''}" onclick="toggleLike('${escapeHtml(row.id)}', this)" aria-label="إعجاب">${icon('heart', 20, like.mine ? 'currentColor' : 'none')}<span class="like-count">${like.count || ''}</span></button>` : ''}
            <button class="act-btn" onclick="sharePost('${escapeHtml(row.id)}')" aria-label="مشاركة">${icon('share', 20)}<span>مشاركة</span></button>
            ${compact ? `<span class="rec-status ${status.cls} act-end">${status.text}</span>` : `<button class="act-btn act-end" onclick="openUserProfile('${escapeHtml(row.user_id)}')">${icon('users', 20)}<span>الملف</span></button>`}
        </div>`;

    return `
        <article class="post-card feed-card">
            ${header}
            <div class="ach-panel">
                <div class="ach-left">
                    <span class="ach-tag">${icon('trophy', 14)} رقم قياسي جديد</span>
                    <div class="ach-ex">${escapeHtml(exerciseName)}</div>
                    ${compact ? `<div class="post-time">${escapeHtml(timeAgo(row.created_at))}</div>` : ''}
                </div>
                <div class="ach-right">
                    <div class="ach-weight">${fmtKg(row.weight_kg)}<span>kg</span></div>
                    <div class="ach-reps">× ${escapeHtml(row.reps)} تكرار</div>
                </div>
            </div>
            ${video}
            ${actions}
        </article>`;
}

async function loadFeed() {
    const container = document.getElementById('tab-feed');
    const emptyState = document.getElementById('feed-empty-state');
    if (!container) return;

    try {
        const { data, error } = await supabaseClient
            .from('records')
            .select('id,user_id,weight_kg,reps,video_url,verification_status,created_at,exercises!records_exercise_id_fkey(name),profiles!records_user_id_fkey(full_name, is_verified,gym_name,avatar_url)')
            .order('created_at', { ascending: false })
            .limit(30);

        if (error) throw error;

        container.querySelectorAll('.post-card').forEach(el => el.remove());

        if (!data || data.length === 0) {
            if (emptyState) emptyState.style.display = 'block';
            return;
        }
        if (emptyState) emptyState.style.display = 'none';

        feedCache = {};
        data.forEach(r => { feedCache[r.id] = r; });
        const likes = await fetchLikes(data.map(r => r.id));
        container.insertAdjacentHTML('beforeend', data.map(r => achievementCardHtml(r, likes)).join(''));
    } catch (err) {
        console.error('Feed Error:', err);
        if (emptyState) {
            emptyState.style.display = 'block';
            emptyState.querySelector('h3').innerText = 'مش قادر أجيب النشاطات';
            emptyState.querySelector('p').innerText = err.message;
        }
    }
}

async function toggleLike(recordId, btn) {
    if (!likesAvailable || !currentUser) return;
    const wasLiked = btn.classList.contains('liked');
    const cnt = btn.querySelector('.like-count');
    const n = parseInt(cnt.textContent || '0', 10) || 0;
    const setState = (liked, count) => {
        btn.classList.toggle('liked', liked);
        const svg = btn.querySelector('svg');
        if (svg) svg.setAttribute('fill', liked ? 'currentColor' : 'none');
        cnt.textContent = count > 0 ? count : '';
    };
    setState(!wasLiked, Math.max(0, n + (wasLiked ? -1 : 1)));
    try {
        const q = wasLiked
            ? supabaseClient.from('post_likes').delete().eq('record_id', recordId).eq('user_id', currentUser.id)
            : supabaseClient.from('post_likes').insert({ record_id: recordId, user_id: currentUser.id });
        const { error } = await q;
        if (error) throw error;
    } catch (err) {
        console.error('Like Error:', err);
        setState(wasLiked, n);
        showToast('مش قادر أسجل الإعجاب', 'error');
    }
}

async function sharePost(recordId) {
    const r = feedCache[recordId] || {};
    const who = (r.profiles && r.profiles.full_name) || 'لاعب';
    const ex = r.exercises ? r.exercises.name : 'تمرين';
    const text = `${who} سجّل ${fmtKg(r.weight_kg)} كجم × ${r.reps} في ${ex} على LIFTR`;
    const url = appReturnUrl();
    try {
        if (navigator.share) {
            await navigator.share({ title: 'LIFTR', text, url });
            return;
        }
        await navigator.clipboard.writeText(text + ' ' + url);
        showToast('اتنسخ النص والرابط', 'info');
    } catch (err) {
        if (err && err.name === 'AbortError') return;
        showToast('مش قادر أشارك دلوقتي', 'error');
    }
}

// ==========================================
// بروفايل الرياضي: Big 3 + رسم التطور + شارات + تبويبات
// (بتتعرض في بروفايلي وبروفايل أي لاعب)
// ==========================================
const athleteCache = {};
let gymBoardCache = { at: 0, rows: [] };

function bestOf(records, exerciseId) {
    let best = null;
    records.forEach(r => {
        if (r.exercise_id !== exerciseId) return;
        if (!best || Number(r.weight_kg) > Number(best.weight_kg)) best = r;
    });
    return best;
}

function bigTotal(records, lifts) {
    let sum = 0;
    lifts.forEach(l => {
        if (!l.id) return;
        const b = bestOf(records, l.id);
        if (b) sum += Number(b.weight_kg);
    });
    return sum;
}

async function gymRankFor(userId, gymName, lifts) {
    const gym = normText(gymName);
    if (!gym) return null;
    if (Date.now() - gymBoardCache.at > 60000) {
        const { data, error } = await supabaseClient
            .from('records')
            .select('user_id,exercise_id,weight_kg,profiles!records_user_id_fkey(gym_name)')
            .eq('verification_status', 'approved')
            .limit(1000);
        if (error) throw error;
        gymBoardCache = { at: Date.now(), rows: data || [] };
    }
    const byUser = {};
    gymBoardCache.rows.forEach(r => {
        if (normText(r.profiles && r.profiles.gym_name) !== gym) return;
        (byUser[r.user_id] = byUser[r.user_id] || []).push(r);
    });
    const totals = Object.keys(byUser)
        .map(uid => ({ uid, total: bigTotal(byUser[uid], lifts) }))
        .filter(t => t.total > 0)
        .sort((a, b) => b.total - a.total);
    const idx = totals.findIndex(t => t.uid === userId);
    if (idx === -1) return null;
    return { rank: idx + 1, of: totals.length };
}


// مستوى اللاعب في كل رفعة: نسبة الرقم لوزن الجسم (معايير شائعة)
const LEVELS = [
    { name: 'مبتدئ', k: { bench: 0.5, squat: 0.75, deadlift: 1.0 } },
    { name: 'متوسط', k: { bench: 1.0, squat: 1.25, deadlift: 1.5 } },
    { name: 'متقدم', k: { bench: 1.5, squat: 1.75, deadlift: 2.0 } },
    { name: 'نخبة', k: { bench: 2.0, squat: 2.5, deadlift: 2.75 } }
];
function levelFor(key, weight, bodyWeight) {
    const bw = Number(bodyWeight) > 0 ? Number(bodyWeight) : 80;
    let lvl = 0;
    LEVELS.forEach((L, i) => { if (weight >= L.k[key] * bw) lvl = i + 1; });
    const nextL = LEVELS[lvl];
    const prevT = lvl > 0 ? LEVELS[lvl - 1].k[key] * bw : 0;
    const nextT = nextL ? nextL.k[key] * bw : null;
    const pct = nextT ? Math.max(4, Math.min(100, Math.round(((weight - prevT) / (nextT - prevT)) * 100))) : 100;
    return { lvl, name: lvl > 0 ? LEVELS[lvl - 1].name : 'جديد', next: nextT ? Math.ceil(nextT) : null, nextName: nextL ? nextL.name : null, pct };
}
function sparkHtml(points) {
    if (points.length < 2) return '';
    const W = 64, H = 22;
    const vs = points.map(p => p.v);
    const lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
    const sp = hi === lo ? 1 : hi - lo;
    const d = points.map((p, i) => (i ? 'L' : 'M') + (i / (points.length - 1) * W).toFixed(1) + ' ' + (H - 3 - ((p.v - lo) / sp) * (H - 6)).toFixed(1)).join(' ');
    return `<svg class="spark" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" aria-hidden="true"><path d="${d}"/></svg>`;
}

function chartHtml(points) {
    if (points.length < 2) {
        return `<div class="empty-state compact">${icon('chart', 28)}<p>الرسم بيظهر لما يبقى فيه رقمين معتمدين على الأقل في التمرين ده.</p></div>`;
    }
    const W = 320, H = 150, pad = { l: 36, r: 14, t: 14, b: 26 };
    const vs = points.map(p => p.v);
    let lo = Math.min.apply(null, vs), hi = Math.max.apply(null, vs);
    if (hi === lo) { lo -= 5; hi += 5; }
    const span = hi - lo;
    lo -= span * 0.12; hi += span * 0.12;
    const t0 = points[0].t, t1 = points[points.length - 1].t;
    const tx = t => pad.l + (t1 === t0 ? 0 : ((t - t0) / (t1 - t0)) * (W - pad.l - pad.r));
    const ty = v => pad.t + (1 - (v - lo) / (hi - lo)) * (H - pad.t - pad.b);
    const line = points.map((p, i) => (i ? 'L' : 'M') + tx(p.t).toFixed(1) + ' ' + ty(p.v).toFixed(1)).join(' ');
    const area = line + ` L${tx(t1).toFixed(1)} ${H - pad.b} L${tx(t0).toFixed(1)} ${H - pad.b} Z`;
    const grid = [0, 0.5, 1].map(f => {
        const v = lo + (hi - lo) * f;
        const y = ty(v);
        return `<line x1="${pad.l}" x2="${W - pad.r}" y1="${y.toFixed(1)}" y2="${y.toFixed(1)}" class="ch-grid"/><text x="${pad.l - 6}" y="${(y + 3.5).toFixed(1)}" class="ch-lbl" text-anchor="end">${Math.round(v)}</text>`;
    }).join('');
    const fmtD = t => new Date(t).toLocaleDateString('ar-EG', { day: 'numeric', month: 'short' });
    const last = points[points.length - 1];
    const dots = points.map((p, i) => `<circle cx="${tx(p.t).toFixed(1)}" cy="${ty(p.v).toFixed(1)}" r="${i === points.length - 1 ? 4.5 : 3}" class="${i === points.length - 1 ? 'ch-dot last' : 'ch-dot'}"/>`).join('');
    return `
        <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="تطور القوة">
            ${grid}
            <path d="${area}" class="ch-area"/>
            <path d="${line}" class="ch-line"/>
            ${dots}
            <text x="${pad.l}" y="${H - 6}" class="ch-lbl" text-anchor="start">${escapeHtml(fmtD(t0))}</text>
            <text x="${W - pad.r}" y="${H - 6}" class="ch-lbl" text-anchor="end">${escapeHtml(fmtD(t1))}</text>
        </svg>
        <div class="chart-foot"><span>أحسن رقم</span><b>${fmtKg(last.v)} kg</b></div>`;
}

function chartPointsFor(records, exerciseId) {
    const rows = records
        .filter(r => r.exercise_id === exerciseId)
        .sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    let runMax = 0;
    const pts = [];
    rows.forEach(r => {
        const w = Number(r.weight_kg);
        if (w > runMax) {
            runMax = w;
            pts.push({ t: new Date(r.created_at).getTime(), v: w });
        }
    });
    return pts;
}

function selectChartLift(hostId, key) {
    const c = athleteCache[hostId];
    if (!c) return;
    const lift = c.lifts.find(l => l.key === key);
    document.querySelectorAll(`#${hostId} .chart-chip`).forEach(b => b.classList.toggle('active', b.dataset.key === key));
    const box = document.querySelector(`#${hostId} .chart-box`);
    if (box) box.innerHTML = lift && lift.id ? chartHtml(chartPointsFor(c.records, lift.id)) : chartHtml([]);
}

function switchAthleteTab(hostId, which) {
    document.querySelectorAll(`#${hostId} .seg-tab`).forEach(b => b.classList.toggle('active', b.dataset.tab === which));
    document.querySelectorAll(`#${hostId} .tab-panel`).forEach(p => p.classList.toggle('hidden', p.dataset.panel !== which));
}

function badgesFor(records, lifts) {
    const approved = records.filter(r => r.verification_status === 'approved');
    const liftsDone = lifts.filter(l => l.id && approved.some(r => r.exercise_id === l.id)).length;
    const top = approved.reduce((m, r) => Math.max(m, Number(r.weight_kg)), 0);
    return [
        { icon: 'check', title: 'أول رقم معتمد', hint: 'أول رقم يتوافق عليه', cur: Math.min(approved.length, 1), max: 1 },
        { icon: 'dumbbell', title: 'نادي الـ 100', hint: 'رقم معتمد 100 كجم أو أكتر', cur: Math.min(top, 100), max: 100, unit: 'kg' },
        { icon: 'medal', title: 'الثلاثي الكامل', hint: 'رقم معتمد في Bench وSquat وDeadlift', cur: liftsDone, max: 3 },
        { icon: 'bolt', title: '5 أرقام', hint: '5 أرقام معتمدة', cur: Math.min(approved.length, 5), max: 5 }
    ].map(b => Object.assign(b, { on: b.cur >= b.max }));
}

function recordRowHtml(r, showStatus) {
    const st = STATUS_LABEL[r.verification_status] || STATUS_LABEL.pending;
    return `
        <div class="lb-row rec-row">
            <div class="rec-ico">${icon('dumbbell', 18)}</div>
            <div class="user-meta">
                <h4>${escapeHtml(r.exercises ? r.exercises.name : 'تمرين')}</h4>
                <p>${escapeHtml(r.reps)} تكرار · ${escapeHtml(timeAgo(r.created_at))}${showStatus ? ` <span class="rec-status ${st.cls}">${st.text}</span>` : ''}</p>
            </div>
            <div class="weight-display">${fmtKg(r.weight_kg)}<span class="unit">kg</span></div>
        </div>`;
}

async function loadAthleteSections(hostId, userId, profile, isSelf) {
    const host = document.getElementById(hostId);
    if (!host) return;
    host.innerHTML = skeletonRows(3);
    try {
        if (exercisesCache.length === 0) await loadExerciseCatalogue();
        const lifts = big3List();

        let q = supabaseClient
            .from('records')
            .select('id,user_id,exercise_id,weight_kg,reps,video_url,verification_status,created_at,exercises!records_exercise_id_fkey(name),profiles!records_user_id_fkey(full_name, is_verified,gym_name,avatar_url)')
            .eq('user_id', userId)
            .order('created_at', { ascending: false })
            .limit(300);
        const { data, error } = await q;
        if (error) throw error;
        const all = data || [];
        const approved = all.filter(r => r.verification_status === 'approved');
        athleteCache[hostId] = { records: approved, lifts };

        let rankInfo = null;
        try { rankInfo = await gymRankFor(userId, profile.gym_name, lifts); } catch (e) { rankInfo = null; }
        const total = bigTotal(approved, lifts);

        const big3Html = lifts.map(l => {
            const b = l.id ? bestOf(approved, l.id) : null;
            if (!b) {
                return `
                <div class="big-card empty">
                    <div class="big-top"><span class="big-en">${l.en}</span></div>
                    <div class="big-val">—</div>
                    <span class="big-ar">لسه مفيش رقم معتمد</span>
                </div>`;
            }
            const pts = chartPointsFor(approved, l.id);
            const lv = levelFor(l.key, Number(b.weight_kg), profile.body_weight);
            const delta = pts.length >= 2 ? pts[pts.length - 1].v - pts[pts.length - 2].v : 0;
            const ratio = Number(profile.body_weight) > 0 ? (Number(b.weight_kg) / Number(profile.body_weight)).toFixed(2) : null;
            return `
                <div class="big-card lv${lv.lvl}">
                    <div class="big-top"><span class="big-en">${l.en}</span><span class="lv-chip">${lv.name}</span></div>
                    <div class="big-val">${fmtKg(b.weight_kg)}<span>kg</span></div>
                    <div class="big-meta">${delta > 0 ? `<span class="trend up">+${fmtKg(delta)}</span>` : '<span class="trend"></span>'}${sparkHtml(pts)}</div>
                    <div class="lv-bar"><i style="width:${lv.pct}%"></i></div>
                    <span class="big-ar">${lv.next ? 'باقي ' + fmtKg(lv.next - Number(b.weight_kg)) + ' كجم لـ ' + lv.nextName : 'أعلى مستوى'}${ratio ? ' · ' + ratio + 'x وزنك' : ''}</span>
                </div>`;
        }).join('');

        const likes = await fetchLikes(all.map(r => r.id));
        all.forEach(r => { feedCache[r.id] = r; });
        const posts = all.filter(r => isSelf || r.verification_status === 'approved');
        const postsHtml = posts.length
            ? posts.map(r => achievementCardHtml(r, likes, { compact: true })).join('')
            : `<div class="empty-state compact">${icon('video', 28)}<p>مفيش منشورات لسه.</p></div>`;

        const numsRows = (isSelf ? all : approved);
        const numsHtml = isSelf
            ? '<div id="profile-pr-list"></div>'
            : (numsRows.length ? numsRows.map(r => recordRowHtml(r, false)).join('') : `<div class="empty-state compact"><p>مفيش أرقام معتمدة لسه.</p></div>`);

        const badges = badgesFor(all, lifts);
        const firstLift = lifts.find(l => l.id && approved.some(r => r.exercise_id === l.id)) || lifts[0];

        host.innerHTML = `
            ${(rankInfo || total > 0) ? `
            <div class="rank-strip">
                ${rankInfo ? `<div class="rs-item"><span class="rs-lbl">ترتيبه في جيمه</span><b>#${rankInfo.rank}<small> من ${rankInfo.of}</small></b></div>` : ''}
                <div class="rs-item"><span class="rs-lbl">مجموع Big 3</span><b>${total > 0 ? fmtKg(total) : '—'}<small> kg</small></b></div>
            </div>` : ''}
            <div class="sec-title"><h3>الأرقام الأساسية</h3></div>
            <div class="big-grid">${big3Html}</div>

            <div class="sec-title"><h3>تطور القوة</h3></div>
            <div class="chart-card">
                <div class="chart-chips">
                    ${lifts.map(l => `<button type="button" class="chart-chip ${l.key === firstLift.key ? 'active' : ''}" data-key="${l.key}" onclick="selectChartLift('${hostId}','${l.key}')">${l.ar}</button>`).join('')}
                </div>
                <div class="chart-box">${firstLift.id ? chartHtml(chartPointsFor(approved, firstLift.id)) : chartHtml([])}</div>
            </div>

            <div class="sec-title"><h3>الشارات</h3></div>
            <div class="badge-grid">
                ${badges.map(b => `
                    <div class="ach-badge ${b.on ? 'on' : ''}" title="${escapeHtml(b.hint)}">
                        <span class="ab-ico">${icon(b.on ? b.icon : 'lock', 22)}</span>
                        <span class="ab-t">${b.title}</span>
                        <span class="ab-h">${b.on ? 'تم الإنجاز' : b.hint}</span>
                        <span class="ab-prog"><i style="width:${Math.round(b.cur / b.max * 100)}%"></i></span>
                        <span class="ab-num">${fmtKg(b.cur)}/${b.max}</span>
                    </div>`).join('')}
            </div>

            <div class="seg-tabs">
                <button type="button" class="seg-tab active" data-tab="nums" onclick="switchAthleteTab('${hostId}','nums')">الأرقام القياسية</button>
                <button type="button" class="seg-tab" data-tab="posts" onclick="switchAthleteTab('${hostId}','posts')">المنشورات</button>
            </div>
            <div class="tab-panel" data-panel="nums">${numsHtml}</div>
            <div class="tab-panel hidden" data-panel="posts">${postsHtml}</div>`;
        if (isSelf) renderProfilePRs();
    } catch (err) {
        console.error('Athlete Sections Error:', err);
        host.innerHTML = `<div class="empty-state compact"><p>مش قادر أجيب بيانات اللاعب: ${escapeHtml(err.message)}</p></div>`;
    }
}

// ==========================================
// تسجيل PR على خطوات
// ==========================================
let prStep = 1;
let prVideoUrl = null;

// ==========================================
// اختيار التمرين بالجسم (عضلة -> تمارينها) - خطوة 1 في تسجيل الرقم
// الصور كلها في ملف واحد (أطلس) مدمج جوه ملف الستايل
// ==========================================
const PR_ATLAS = { bbox: {"chest_upper|front":[25.7,19.3,74.3,24.9],"chest_mid|front":[27.2,20.1,72.7,29.7],"chest_lower|front":[29.1,24.0,71.0,31.5],"abs|front":[32.6,27.1,67.4,50.9],"abs|back":[32.9,27.9,67.1,50.8],"lats|front":[27.7,23.9,72.3,33.5],"lats|back":[28.1,24.3,72.1,45.8],"mid_back|back":[33.1,12.2,66.9,35.3],"upper_back|back":[29.4,10.1,70.6,27.5],"lower_back|front":[41.3,18.6,58.7,46.7],"lower_back|back":[38.6,19.0,61.4,48.5],"triceps_long|front":[28.1,27.7,71.8,32.6],"triceps_long|back":[22.5,23.4,77.5,36.8],"triceps_lateral|front":[21.2,26.9,78.8,29.6],"triceps_lateral|back":[20.8,24.9,79.2,36.8],"triceps_medial|front":[25.7,30.1,74.3,35.8],"triceps_medial|back":[21.1,24.7,78.9,37.2],"biceps|front":[20.0,22.5,80.0,38.9],"biceps|back":[20.0,29.7,80.0,36.0],"forearms|front":[9.4,33.3,90.6,58.0],"forearms|back":[9.4,32.2,90.6,58.0],"delt_front|front":[24.1,18.5,75.9,26.2],"delt_side|front":[21.0,18.9,79.0,26.8],"delt_side|back":[21.0,18.9,79.0,25.4],"delt_rear|front":[21.9,25.4,78.1,27.5],"delt_rear|back":[21.9,19.4,78.1,27.0],"quads|front":[30.5,45.2,69.5,78.2],"quads|back":[30.5,53.1,69.5,74.7],"hamstrings|front":[34.2,59.4,65.8,77.7],"hamstrings|back":[34.2,53.9,65.8,75.5],"glutes|front":[31.6,43.2,68.4,52.5],"glutes|back":[32.1,42.2,68.4,57.6],"calves|front":[33.4,71.5,66.6,87.6],"calves|back":[33.4,70.2,66.6,89.7],"adductors|front":[39.7,49.5,60.0,78.4],"adductors|back":[36.9,52.5,63.1,75.9]} };
// كروت معلومات العضلات (محتوى معتمد من المستخدم، مصادره جوه كل كارت)
const MUSCLE_CARDS = {"chest_upper":{"title_ar":"أعلى الصدر","title_en":"PECTORALIS MAJOR · CLAVICULAR HEAD","origin_ar":"النص الأمامي من عظمة الترقوة","origin_en":"Clavicle (medial half)","insertion_ar":"أعلى عظمة العضد","insertion_en":"Humerus (crest of greater tubercle)","concentric_ar":"بتقرب دراعك لجسمك، وبترفعه قدام، وبتلفه لجوا.","eccentric_ar":"بتطول لما دراعك يبعد عن جسمك أو يرجع ورا بتحكم، زي نزول البنش إنكلاين أو فتح الدمبل.","exercises_ar":["بنش إنكلاين بالدمبل","جهاز الدفع العلوي","فتح كابل من تحت لفوق"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Pectoralis major (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Pectoralis_major"}]},"chest_mid":{"title_ar":"منتصف الصدر","title_en":"PECTORALIS MAJOR · STERNOCOSTAL HEAD","origin_ar":"عظمة القص والغضاريف الأمامية للضلوع العلوية","origin_en":"Sternum and upper costal cartilages","insertion_ar":"أعلى عظمة العضد","insertion_en":"Humerus (crest of greater tubercle)","concentric_ar":"بتقرب دراعك لنص جسمك بقوة، زي الضغط في البنش المستوي.","eccentric_ar":"بتطول لما تفتح دراعك جنب جسمك بتحكم، زي نزول الفلاي أو البنش.","exercises_ar":["بنش مستوي بالدمبل","فراشة","كابل كروس"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Pectoralis major (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Pectoralis_major"}]},"chest_lower":{"title_ar":"أسفل الصدر","title_en":"PECTORALIS MAJOR · ABDOMINAL PART","origin_ar":"الغضاريف السفلية للضلوع ولفافة عضلة البطن الأمامية","origin_en":"Lower costal cartilages and rectus sheath","insertion_ar":"أعلى عظمة العضد","insertion_en":"Humerus (crest of greater tubercle)","concentric_ar":"بتنزّل دراعك من فوق لتحت وبتقربه لجسمك، زي الديبس.","eccentric_ar":"بتطول لما دراعك يطلع فوق مستوى الكتف بتحكم، زي طلعة الديبس البطيئة.","exercises_ar":["ديبس بميل قدام","بنش ديكلاين","كابل كروس من فوق لتحت"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Pectoralis major (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Pectoralis_major"}]},"abs":{"title_ar":"البطن","title_en":"RECTUS ABDOMINIS","origin_ar":"عظمة العانة من قدام الحوض","origin_en":"Pubic crest and symphysis","insertion_ar":"غضاريف الضلوع من 5 لـ 7 وعظمة القص","insertion_en":"Costal cartilages 5-7 and xiphoid process","concentric_ar":"بتلف العمود الفقري وبتقرب صدرك لحوضك، زي الكرانش.","eccentric_ar":"بتطول لما جذعك يفرد أو يميل لورا بتحكم، زي النزول البطيء في الكرانش.","exercises_ar":["كرانش","رفع الرجل معلق","بلانك"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.4","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-4-axial-muscles-of-the-abdominal-wall-and-thorax"},{"name":"Wikipedia: Rectus abdominis muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Rectus_abdominis_muscle"}]},"lats":{"title_ar":"الجناح (لاتس)","title_en":"LATISSIMUS DORSI","origin_ar":"الفقرات الصدرية والقطنية السفلية، والحوض، والضلوع السفلية","origin_en":"Lower thoracic/lumbar vertebrae, iliac crest, lower ribs","insertion_ar":"أعلى عظمة العضد من قدام","insertion_en":"Humerus (intertubercular groove)","concentric_ar":"بتسحب دراعك لتحت ولورا ناحية جسمك، زي العقلة والسحب العالي.","eccentric_ar":"بتطول لما دراعك يطلع فوق راسك بتحكم، زي طلعة السحب العالي البطيئة.","exercises_ar":["سحب عالي","عقلة","سحب عالي ون هاند كيبل"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Latissimus dorsi muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Latissimus_dorsi_muscle"}]},"upper_back":{"title_ar":"أعلى الظهر والتراب","title_en":"UPPER TRAPEZIUS · LEVATOR SCAPULAE","origin_ar":"قاع الجمجمة والفقرات الرقبية","origin_en":"Skull base and cervical vertebrae","insertion_ar":"الترقوة وأعلى لوح الكتف","insertion_en":"Lateral clavicle and acromion","concentric_ar":"بترفع كتفك ناحية ودنك، زي هزة الكتفين (شرج).","eccentric_ar":"بتطول لما كتفك ينزل لتحت بتحكم مع الوزن.","exercises_ar":["تراب بالدمبل واقف","سحب على السميث"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Trapezius (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Trapezius"}]},"mid_back":{"title_ar":"منتصف الظهر","title_en":"RHOMBOIDS · MIDDLE TRAPEZIUS","origin_ar":"الفقرات الرقبية والصدرية العلوية","origin_en":"C7-T5 vertebrae","insertion_ar":"الحد الداخلي للوح الكتف","insertion_en":"Medial border of scapula","concentric_ar":"بتقرب لوحي كتفك لبعض، زي آخر حركة في السحب الأرضي.","eccentric_ar":"بتطول لما كتفك يتباعد قدام بتحكم، زي رجوع السحب البطيء.","exercises_ar":["T bar","سحب أرضي ماسكة واسعة","كيلسو شراجز (ضم لوحين الكتف)"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Rhomboid muscles (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Rhomboid_muscles"}]},"lower_back":{"title_ar":"أسفل الظهر","title_en":"ERECTOR SPINAE","origin_ar":"العجز والحوض من ورا","origin_en":"Sacrum and iliac crest","insertion_ar":"الضلوع والفقرات طول العمود الفقري","insertion_en":"Ribs and vertebrae along the spine","concentric_ar":"بتفرد ظهرك وبتثبت جذعك، زي طلعة الديدلفت.","eccentric_ar":"بتطول مع انحناء الجذع قدام بتحكم وظهر ثابت، زي نزول الديدلفت البطيء.","exercises_ar":["ديدلفت","هايبر إكستنشن"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.3/11.4","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-4-axial-muscles-of-the-abdominal-wall-and-thorax"},{"name":"Wikipedia: Erector spinae muscles (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Erector_spinae_muscles"}]},"triceps_long":{"title_ar":"ترايسبس: الرأس الطويل","title_en":"TRICEPS BRACHII · LONG HEAD","origin_ar":"أسفل مفصل الكتف، في عظمة اللوح","origin_en":"Infraglenoid tubercle","insertion_ar":"طرف عظمة الزند عند المرفق","insertion_en":"Olecranon","concentric_ar":"بتقصر وتفرد المرفق، وبتساعد في تثبيت مفصل الكتف.","eccentric_ar":"مفيش انبساط نشط. بتطول لما المرفق يتني وانت بتنزّل الوزن بتحكم، وأكتر تمدد لما الدراع فوق الراس.","exercises_ar":["أوفر هيد","ديبس"],"sources":[{"name":"Gray's Anatomy (1918), plate 444","url":"http://ascenttrust.com/Archive/Manual/page444.html"},{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Loyola Lumen Dissector: Triceps","url":"https://www.lumen.luc.edu/lumen/meded/grossanatomy/dissector/muscles/tric.htm"},{"name":"Maeo et al. 2022, Eur J Sport Sci (PubMed 35819335)","url":"https://pubmed.ncbi.nlm.nih.gov/35819335"}]},"triceps_lateral":{"title_ar":"ترايسبس: الرأس الجانبي","title_en":"TRICEPS BRACHII · LATERAL HEAD","origin_ar":"خلف عظمة العضد من فوق","origin_en":"Posterior humerus, above radial groove","insertion_ar":"طرف عظمة الزند عند المرفق","insertion_en":"Olecranon","concentric_ar":"بتفرد المرفق، وأكتر رأس ظاهر في شكل الترايسبس من برا.","eccentric_ar":"بتطول لما المرفق يتني بتحكم، زي نزول التراي بالكابل البطيء.","exercises_ar":["تراي بالكابل حبل","كيك باك بالدمبل","بوش داون"],"sources":[{"name":"Gray's Anatomy (1918), plate 444","url":"http://ascenttrust.com/Archive/Manual/page444.html"},{"name":"Wikipedia: Triceps (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Triceps"}]},"triceps_medial":{"title_ar":"ترايسبس: الرأس الإنسي","title_en":"TRICEPS BRACHII · MEDIAL HEAD","origin_ar":"خلف عظمة العضد من تحت","origin_en":"Posterior humerus, below radial groove","insertion_ar":"طرف عظمة الزند عند المرفق","insertion_en":"Olecranon","concentric_ar":"بتفرد المرفق في كل التمارين، حتى بالقبضة المعكوسة.","eccentric_ar":"بتطول لما المرفق يتني بتحكم تحت الوزن.","exercises_ar":["تراي قبضة معكوسة","ديبس","ضغط ضيق بالبار"],"sources":[{"name":"Gray's Anatomy (1918), plate 444","url":"http://ascenttrust.com/Archive/Manual/page444.html"},{"name":"Wikipedia: Triceps (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Triceps"}]},"biceps":{"title_ar":"بايسبس","title_en":"BICEPS BRACHII","origin_ar":"رأس طويل من فوق حفرة مفصل الكتف، ورأس قصير من ناتئ لوح الكتف","origin_en":"Supraglenoid tubercle (long), coracoid process (short)","insertion_ar":"عظمة الكعبرة في الساعد","insertion_en":"Radial tuberosity","concentric_ar":"بتني مرفقك وبتلف كفك لفوق، زي الكيرل.","eccentric_ar":"بتطول لما مرفقك يفرد بتحكم، زي نزول الكيرل البطيء.","exercises_ar":["بريتشر كيرل","نو شيت كيرل","هامر كيرل"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Biceps (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Biceps"}]},"forearms":{"title_ar":"سواعد","title_en":"FOREARM FLEXORS · EXTENSORS","origin_ar":"حول نهايات عظمة العضد عند المرفق","origin_en":"Medial and lateral epicondyles of humerus","insertion_ar":"عظام الرسغ والأصابع","insertion_en":"Wrist and finger bones","concentric_ar":"بتني وبتفرد رسغك وبتقفل قبضتك، زي قبضة البار.","eccentric_ar":"بتطول مع فتح القبضة أو فرد الرسغ بتحكم تحت الوزن.","exercises_ar":["كيرل رسغ بالبار","مشي المزارع (فارمر ووك)","هامر كيرل"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"}]},"delt_front":{"title_ar":"كتف أمامي","title_en":"DELTOID · ANTERIOR (CLAVICULAR)","origin_ar":"الثلث الأمامي من عظمة الترقوة","origin_en":"Lateral third of clavicle","insertion_ar":"منتصف عظمة العضد من برا","insertion_en":"Deltoid tuberosity of humerus","concentric_ar":"بترفع دراعك قدامك، وبتشارك في ضغط الكتف.","eccentric_ar":"بتطول لما دراعك ينزل من قدام بتحكم.","exercises_ar":["رفع أمامي بالدمبل","ضغط كتف بالبار","رفع أمامي بالكابل"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Deltoid muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Deltoid_muscle"}]},"delt_side":{"title_ar":"كتف جانبي","title_en":"DELTOID · LATERAL (ACROMIAL)","origin_ar":"ناتئ لوح الكتف (الأكروميون)","origin_en":"Acromion of scapula","insertion_ar":"منتصف عظمة العضد من برا","insertion_en":"Deltoid tuberosity of humerus","concentric_ar":"بترفع دراعك للجنب لحد مستوى الكتف.","eccentric_ar":"بتطول لما دراعك ينزل من الجنب بتحكم، زي نزول الرفع الجانبي البطيء.","exercises_ar":["رفع جانبي بالدمبل","رفع جانبي بالكابل","رفع جانبي على الجهاز"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Deltoid muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Deltoid_muscle"}]},"delt_rear":{"title_ar":"كتف خلفي","title_en":"DELTOID · POSTERIOR (SPINAL)","origin_ar":"شوكة لوح الكتف","origin_en":"Spine of scapula","insertion_ar":"منتصف عظمة العضد من برا","insertion_en":"Deltoid tuberosity of humerus","concentric_ar":"بتسحب دراعك لورا وبتفتحه للجنب وانت مائل، زي الفلاي الخلفي.","eccentric_ar":"بتطول لما دراعك يرجع قدام جسمك بتحكم.","exercises_ar":["فراشة عكسي","فيس بول"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.5","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-5-muscles-of-the-pectoral-girdle-and-upper-limbs"},{"name":"Wikipedia: Deltoid muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Deltoid_muscle"}]},"quads":{"title_ar":"فخذ أمامي (كوادز)","title_en":"QUADRICEPS FEMORIS","origin_ar":"الحوض (للمستقيمة الفخذية) وأعلى عظمة الفخذ (للباقي)","origin_en":"Ilium (rectus femoris) and femoral shaft (vasti)","insertion_ar":"الرضفة ومنها لعظمة القصبة","insertion_en":"Patella and tibial tuberosity","concentric_ar":"بتفرد ركبتك، زي طلعة السكوات والليج برس.","eccentric_ar":"بتطول مع ثني الركبة بتحكم، زي نزول السكوات البطيء.","exercises_ar":["سكوات بالبار","ليج برس","لانجز"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.6","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-6-appendicular-muscles-of-the-pelvic-girdle-and-lower-limbs"},{"name":"Wikipedia: Quadriceps (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Quadriceps"}]},"hamstrings":{"title_ar":"فخذ خلفي","title_en":"HAMSTRINGS","origin_ar":"عظمة الجلوس في الحوض","origin_en":"Ischial tuberosity","insertion_ar":"خلف أعلى عظمتي الساق","insertion_en":"Proximal tibia and fibula","concentric_ar":"بتني ركبتك وبتسحب فخذك لورا، زي الليج كيرل.","eccentric_ar":"بتطول مع فرد الركبة أو انحناء الجذع بتحكم، زي نزول الرومانيان ديدلفت.","exercises_ar":["رومانيان ديدلفت","ليج كيرل نايم","ليج كيرل قاعد"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.6","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-6-appendicular-muscles-of-the-pelvic-girdle-and-lower-limbs"},{"name":"Wikipedia: Hamstring (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Hamstring"}]},"glutes":{"title_ar":"المؤخرة (جلوت)","title_en":"GLUTEUS MAXIMUS · MEDIUS","origin_ar":"خلف الحوض والعجز","origin_en":"Ilium, sacrum and coccyx","insertion_ar":"أعلى عظمة الفخذ من ورا","insertion_en":"Gluteal tuberosity and iliotibial tract","concentric_ar":"بتفرد حوضك وبتطلع فخذك لورا، زي طلعة الهيب ثراست.","eccentric_ar":"بتطول مع ثني الحوض بتحكم، زي النزول في السكوات العميق.","exercises_ar":["هيب ثراست","سكوات","لانجز مشي"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.6","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-6-appendicular-muscles-of-the-pelvic-girdle-and-lower-limbs"},{"name":"Wikipedia: Gluteus maximus (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Gluteus_maximus"}]},"calves":{"title_ar":"السمانة","title_en":"GASTROCNEMIUS · SOLEUS","origin_ar":"خلف عظمة الفخذ (الجاسترو) وخلف عظام الساق (السوليوس)","origin_en":"Femoral condyles (gastrocnemius), tibia/fibula (soleus)","insertion_ar":"عظمة الكعب عن طريق وتر أخيل","insertion_en":"Calcaneus via Achilles tendon","concentric_ar":"بترفع كعبك وتقف على صوابعك، زي الكالف ريز.","eccentric_ar":"بتطول لما كعبك ينزل تحت مستوى رجلك بتحكم.","exercises_ar":["كالف ريز واقف","كالف ريز قاعد","كالف على الليج برس"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.6","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-6-appendicular-muscles-of-the-pelvic-girdle-and-lower-limbs"},{"name":"Wikipedia: Gastrocnemius muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Gastrocnemius_muscle"},{"name":"Wikipedia: Soleus muscle (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Soleus_muscle"}]},"adductors":{"title_ar":"باطن الفخذ","title_en":"HIP ADDUCTORS","origin_ar":"عظمة العانة من قدام الحوض","origin_en":"Pubis and ischial ramus","insertion_ar":"خلف عظمة الفخذ","insertion_en":"Linea aspera of femur","concentric_ar":"بتقرب فخذك لجسمك، زي جهاز ضم الفخذ.","eccentric_ar":"بتطول لما فخذك يبعد عن جسمك بتحكم، زي النزول في السومو سكوات.","exercises_ar":["جهاز ضم الفخذ","سومو سكوات","ضم بالكابل"],"sources":[{"name":"OpenStax Anatomy & Physiology 2e, 11.6","url":"https://openstax.org/books/anatomy-and-physiology-2e/pages/11-6-appendicular-muscles-of-the-pelvic-girdle-and-lower-limbs"},{"name":"Wikipedia: Adductor muscles of the hip (CC BY-SA)","url":"https://en.wikipedia.org/wiki/Adductor_muscles_of_the_hip"}]}};
let prCardOpen = false;
let prAtlasLoading = false;
function prLoadAtlas() {
    if (prAtlasLoading) return;
    prAtlasLoading = true;
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = 'muscles-atlas.css?v=1';
    document.head.appendChild(l);
}
const PR_GROUPS = [
    { key: 'chest', ar: 'صدر', view: 'front' },
    { key: 'back', ar: 'ظهر', view: 'back' },
    { key: 'shoulders', ar: 'أكتاف', view: 'front' },
    { key: 'arms', ar: 'ذراعين', view: 'front' },
    { key: 'legs', ar: 'أرجل', view: 'front' },
    { key: 'abs', ar: 'بطن', view: 'front' }
];
const PR_PARTS = [{"id":"chest_upper","ar":"أعلى الصدر","g":"chest","v":"front"},{"id":"chest_mid","ar":"منتصف الصدر","g":"chest","v":"front"},{"id":"chest_lower","ar":"أسفل الصدر","g":"chest","v":"front"},{"id":"abs","ar":"البطن","g":"abs","v":"front"},{"id":"lats","ar":"الجناح (لاتس)","g":"back","v":"back"},{"id":"upper_back","ar":"أعلى الظهر والتراب","g":"back","v":"back"},{"id":"mid_back","ar":"منتصف الظهر","g":"back","v":"back"},{"id":"lower_back","ar":"أسفل الظهر","g":"back","v":"back"},{"id":"triceps_long","ar":"ترايسبس (الرأس الطويل)","g":"arms","v":"back"},{"id":"triceps_lateral","ar":"ترايسبس (الرأس الجانبي)","g":"arms","v":"back"},{"id":"triceps_medial","ar":"ترايسبس (الرأس الإنسي)","g":"arms","v":"back"},{"id":"biceps","ar":"بايسبس","g":"arms","v":"front"},{"id":"forearms","ar":"سواعد","g":"arms","v":"front"},{"id":"delt_front","ar":"كتف أمامي","g":"shoulders","v":"front"},{"id":"delt_side","ar":"كتف جانبي","g":"shoulders","v":"front"},{"id":"delt_rear","ar":"كتف خلفي","g":"shoulders","v":"back"},{"id":"quads","ar":"فخذ أمامي (كوادز)","g":"legs","v":"front"},{"id":"hamstrings","ar":"فخذ خلفي","g":"legs","v":"back"},{"id":"glutes","ar":"المؤخرة (جلوت)","g":"legs","v":"back"},{"id":"calves","ar":"السمانة","g":"legs","v":"back"},{"id":"adductors","ar":"باطن الفخذ","g":"legs","v":"front"}];
let prGroup = null;
let prPart = null;
let prMuscleView = 'front';

function prLayerClass(pid, view) {
    const k = pid + '|' + view;
    return (pid === 'base' || PR_ATLAS.bbox[k]) ? 'mfl-' + pid + '-' + view : null;
}

function prViewHtml(view) {
    let h = `<div class="mf-layer ${prLayerClass('base', view)}"></div>`;
    PR_PARTS.forEach(p => {
        const c = prLayerClass(p.id, view);
        if (c) h += `<div class="mf-layer mf-ov ${c}" data-p="${p.id}"></div>`;
    });
    return `<div class="mf-view" data-v="${view}">${h}</div>`;
}

function ensurePrPicker() {
    prLoadAtlas();
    if (document.getElementById('pr-picker')) return;
    const grid = document.getElementById('pr-ex-grid');
    if (!grid) return;
    const wrap = document.createElement('div');
    wrap.id = 'pr-picker';
    wrap.className = 'pr-picker';
    wrap.innerHTML = `
        <div class="pr-chips" id="pr-group-chips">${PR_GROUPS.map(g => `<button type="button" class="chip-item" data-g="${g.key}" onclick="pickMuscle('${g.key}')">${g.ar}</button>`).join('')}</div>
        <div class="pr-chips pr-subchips hidden" id="pr-part-chips"></div>
        <div class="mf-card" id="mf-card">
            <div class="mf-views"><button type="button" class="mf-vbtn active" data-v="front" onclick="setMuscleView('front')">من الأمام</button><button type="button" class="mf-vbtn" data-v="back" onclick="setMuscleView('back')">من الخلف</button></div>
            <div class="mf-viewport" id="mf-viewport"><div class="mf-stage" id="mf-stage">${prViewHtml('front')}${prViewHtml('back')}</div></div>
            <div class="mf-hint" id="mf-hint">اختار العضلة من فوق</div>
            <div class="mf-info" id="mf-info"></div>
        </div>
        <div class="mf-title hidden" id="mf-title"></div>`;
    grid.parentNode.insertBefore(wrap, grid);
    setMuscleView('front', true);
}

function prPartsOf(g) { return PR_PARTS.filter(p => p.g === g); }

function prUpdateLayers() {
    const stage = document.getElementById('mf-stage');
    if (!stage) return;
    stage.querySelectorAll('.mf-glow').forEach(el => el.remove());
    stage.querySelectorAll('.mf-ov').forEach(el => {
        const p = el.dataset.p;
        const part = PR_PARTS.find(x => x.id === p);
        let o = 0;
        if (prPart) o = p === prPart ? 1 : (part && part.g === prGroup ? 0.22 : 0);
        else if (prGroup) o = part && part.g === prGroup ? 0.85 : 0;
        el.style.opacity = o;
        const pulse = !!(prPart && p === prPart && prCardOpen);
        el.classList.toggle('pulse', pulse);
        if (pulse) {
            const g = document.createElement('div');
            g.className = 'mf-layer mf-glow ' + [...el.classList].find(c => c.indexOf('mfl-') === 0);
            el.parentNode.appendChild(g);
        }
    });
}

function prCardHtml(id) {
    const c = MUSCLE_CARDS[id];
    if (!c) return '';
    const e = escapeHtml;
    const srcs = (c.sources || []).map(s => `<a href="${e(s.url)}" target="_blank" rel="noopener">${e(s.name)}</a>`).join(' · ');
    return `<div class="mf-hover"><div class="mf-tilt"><div class="mf-glass"><div class="mf-shine"></div>
        <div class="mg-head"><div class="mg-ic">${icon('dumbbell', 20)}</div><div><h2>${e(c.title_ar)}</h2><span>${e(c.title_en)}</span></div></div>
        <div class="mg-sec"><p><small>البداية</small><b>${e(c.origin_ar)}</b> <em>${e(c.origin_en)}</em></p><p><small>النهاية</small><b>${e(c.insertion_ar)}</b> <em>${e(c.insertion_en)}</em></p></div>
        <div class="mg-sec mg-red"><small>لما تنقبض (Concentric)</small><p>${e(c.concentric_ar)}</p></div>
        <div class="mg-sec mg-blue"><small>لما تطول (Eccentric / تمدد)</small><p>${e(c.eccentric_ar)}</p></div>
        <div class="mg-sec"><small>أشهر تمارينها</small><div class="mg-chs">${(c.exercises_ar || []).map(x => `<i>${e(x)}</i>`).join('')}</div></div>
        <details class="mg-src"><summary>المصادر</summary><div>${srcs}</div></details>
    </div><button type="button" class="mg-cta" onclick="prConfirmPart()">اختيار العضلة</button></div></div>`;
}

function prFocusLayout(scroll) {
    const card = document.getElementById('mf-card');
    if (!card || !card.classList.contains('focus')) return;
    const content = card.closest('.app-content');
    const header = document.querySelector('.app-header');
    const nav = document.querySelector('.app-navbar');
    if (!content || !header || !nav) return;
    const anchor = (() => {
        const sub = document.getElementById('pr-part-chips');
        return sub && !sub.classList.contains('hidden') ? sub : document.getElementById('pr-group-chips');
    })() || card;
    const top = header.getBoundingClientRect().bottom + 6;
    const bottom = nav.getBoundingClientRect().top - 8;
    const offset = card.getBoundingClientRect().top - anchor.getBoundingClientRect().top;
    const h = Math.max(300, Math.round(bottom - top - offset));
    card.style.setProperty('--mf-h', h + 'px');
    card.classList.remove('tight');
    const delta = anchor.getBoundingClientRect().top - top;
    if (scroll) content.scrollTo({ top: content.scrollTop + delta, behavior: 'smooth' });
    else if (Math.abs(delta) > 2) content.scrollTop += delta;
    const vp = document.getElementById('mf-viewport');
    if (vp && vp.clientHeight < 170) card.classList.add('tight');
    prCamera();
}

let prFocusBound = false;
function prBindFocusResize() {
    if (prFocusBound) return;
    prFocusBound = true;
    const f = () => prFocusLayout(false);
    window.addEventListener('resize', f);
    if (window.visualViewport) window.visualViewport.addEventListener('resize', f);
}

function prRenderCard() {
    const box = document.getElementById('mf-info');
    const card = document.getElementById('mf-card');
    const show = !!(prPart && prCardOpen && MUSCLE_CARDS[prPart]);
    if (card) {
        card.classList.toggle('focus', show);
        if (!show) card.style.removeProperty('--mf-h');
    }
    if (!box) return;
    box.innerHTML = show ? prCardHtml(prPart) : '';
    if (show) {
        prBindFocusResize();
        prFocusLayout(true);
        setTimeout(() => prFocusLayout(false), 450);
    }
}

function prConfirmPart() {
    prCardOpen = false;
    prAfterPick(true);
    const grid = document.getElementById('pr-ex-grid');
    if (grid) setTimeout(() => grid.scrollIntoView({ behavior: 'smooth', block: 'nearest' }), 350);
}

function setMuscleView(v, silent) {
    prMuscleView = v;
    const card = document.getElementById('mf-card');
    if (!card) return;
    card.querySelectorAll('.mf-vbtn').forEach(b => b.classList.toggle('active', b.dataset.v === v));
    card.querySelectorAll('.mf-view').forEach(s => s.classList.toggle('on', s.dataset.v === v));
    if (!silent) prCamera();
}

function prCamera() {
    const st = document.getElementById('mf-stage');
    const vp = document.getElementById('mf-viewport');
    if (!st || !vp) return;
    let ids = [];
    if (prPart) ids = [prPart];
    else if (prGroup) ids = prPartsOf(prGroup).map(p => p.id);
    let box = null;
    ids.forEach(id => {
        const b = PR_ATLAS.bbox[id + '|' + prMuscleView];
        if (!b) return;
        box = box ? [Math.min(box[0], b[0]), Math.min(box[1], b[1]), Math.max(box[2], b[2]), Math.max(box[3], b[3])] : b.slice();
    });
    if (!box) { st.style.transform = 'translate(0,0) scale(1)'; return; }
    const sw = st.offsetWidth, sh = st.offsetHeight, vw = vp.clientWidth, vh = vp.clientHeight;
    const bw = Math.max((box[2] - box[0]) / 100 * sw, 24), bh = Math.max((box[3] - box[1]) / 100 * sh, 24);
    const s = Math.max(1, Math.min(3.2, 0.8 * vw / bw, 0.8 * vh / bh));
    const cx = (box[0] + box[2]) / 200, cy = (box[1] + box[3]) / 200;
    const tx = (0.5 - cx) * sw * s, ty = (0.5 - cy) * sh * s;
    st.style.transform = `translate(${tx.toFixed(1)}px,${ty.toFixed(1)}px) scale(${s.toFixed(2)})`;
}

function prShowPartChips() {
    const box = document.getElementById('pr-part-chips');
    if (!box) return;
    if (!prGroup) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    const parts = prPartsOf(prGroup);
    if (parts.length < 2) { box.classList.add('hidden'); box.innerHTML = ''; return; }
    box.classList.remove('hidden');
    box.innerHTML = `<button type="button" class="chip-item sub${prPart ? '' : ' active'}" onclick="pickMusclePart(null)">الكل</button>` +
        parts.map(p => `<button type="button" class="chip-item sub${prPart === p.id ? ' active' : ''}" onclick="pickMusclePart('${p.id}')">${p.ar}</button>`).join('');
}

function prExMatches(ex) {
    if (!prGroup) return false;
    if (prPart && exercisesCache.some(e => e.muscle_part)) {
        // فلترة دقيقة: التمرين لازم يكون متعلّم بالجزء ده (التمارين اللي من غير جزء بتظهر تحت العضلة الكبيرة و"الكل" بس)
        return String(ex.muscle_part || '').split(',').map(x => x.trim()).includes(prPart);
    }
    return ex.muscle_group === prGroup;
}

function prAfterPick(changed) {
    if (!(prPart && MUSCLE_CARDS[prPart])) prCardOpen = false;
    prShowPartChips();
    prUpdateLayers();
    prRenderCard();
    const card = document.getElementById('mf-card');
    if (card) card.classList.add('has-sel');
    const gi = PR_GROUPS.find(x => x.key === prGroup);
    const pi = PR_PARTS.find(x => x.id === prPart);
    const title = document.getElementById('mf-title');
    if (title) { title.textContent = 'تمارين ' + (pi ? pi.ar : gi.ar); title.classList.toggle('hidden', prCardOpen); }
    const hint = document.getElementById('mf-hint'); if (hint) hint.classList.add('hidden');
    prCamera();
    if (changed) {
        const sel = document.getElementById('pr-exercise-select');
        const cur = sel ? sel.value : '';
        const ok = exercisesCache.some(e => prExMatches(e) && String(e.id) === String(cur));
        if (!ok && sel) sel.value = '';
    }
    if (prCardOpen) { const g = document.getElementById('pr-ex-grid'); if (g) g.innerHTML = ''; return; }
    buildPrExerciseGrid(changed);
}

function pickMuscle(key) {
    ensurePrPicker();
    const gi = PR_GROUPS.find(x => x.key === key);
    if (!gi) return;
    const changed = prGroup !== key || prPart !== null;
    prGroup = key;
    prPart = null;
    prCardOpen = false;
    const only = prPartsOf(key);
    if (only.length === 1 && MUSCLE_CARDS[only[0].id]) { prPart = only[0].id; prCardOpen = true; }
    document.querySelectorAll('#pr-group-chips .chip-item').forEach(c => c.classList.toggle('active', c.dataset.g === key));
    setMuscleView(gi.view, true);
    prAfterPick(changed);
}

function pickMusclePart(id) {
    if (!prGroup) return;
    const changed = prPart !== id;
    prPart = id;
    prCardOpen = !!(id && MUSCLE_CARDS[id]);
    if (id) {
        const p = PR_PARTS.find(x => x.id === id);
        if (p) setMuscleView(p.v, true);
    } else {
        const gi = PR_GROUPS.find(x => x.key === prGroup);
        if (gi) setMuscleView(gi.view, true);
    }
    prAfterPick(changed);
}

function resetPrPicker() {
    prGroup = null;
    prPart = null;
    prCardOpen = false;
    const wrap = document.getElementById('pr-picker');
    if (!wrap) return;
    wrap.querySelectorAll('.chip-item.active').forEach(c => c.classList.remove('active'));
    prShowPartChips();
    prUpdateLayers();
    prRenderCard();
    const card = document.getElementById('mf-card'); if (card) card.classList.remove('has-sel');
    const title = document.getElementById('mf-title'); if (title) title.classList.add('hidden');
    const hint = document.getElementById('mf-hint'); if (hint) hint.classList.remove('hidden');
    setMuscleView('front', true);
    prCamera();
}

function buildPrExerciseGrid(animate) {
    const grid = document.getElementById('pr-ex-grid');
    if (!grid) return;
    ensurePrPicker();
    const select = document.getElementById('pr-exercise-select');
    const current = select ? select.value : '';
    if (!prGroup) { grid.innerHTML = ''; return; }
    const list = exercisesCache.filter(prExMatches);
    if (list.length === 0) { grid.innerHTML = '<div class="search-note">سيتوفر قريبًا بإذن الله</div>'; return; }
    grid.classList.remove('swap');
    if (animate === true) { void grid.offsetWidth; grid.classList.add('swap'); }
    grid.innerHTML = list.map(ex => `
        <button type="button" class="pr-ex ${String(ex.id) === String(current) ? 'active' : ''}" data-id="${escapeHtml(ex.id)}" onclick="pickPrExercise('${escapeHtml(ex.id)}')">
            ${icon('dumbbell', 18)}<span>${escapeHtml(ex.name)}</span>
        </button>`).join('');
}

function pickPrExercise(id) {
    const select = document.getElementById('pr-exercise-select');
    if (select) select.value = id;
    document.querySelectorAll('#pr-ex-grid .pr-ex').forEach(b => b.classList.toggle('active', b.dataset.id === String(id)));
}

let prStepTimer = null;
function goPrStep(n, dir) {
    // dir: 'fwd' (التالي) أو 'back' (رجوع) = بانتقال سلس. من غير dir = فوري (ريسيت)
    const steps = document.querySelectorAll('#tab-record .pr-step');
    const prevEl = Array.from(steps).find(p => !p.classList.contains('hidden'));
    const target = Array.from(steps).find(p => Number(p.dataset.step) === n);
    const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const animate = !!dir && !reduce && prevEl && target && prevEl !== target;
    if (prStepTimer) { clearTimeout(prStepTimer); prStepTimer = null; }
    steps.forEach(p => p.classList.remove('pr-out-fwd', 'pr-out-back', 'pr-in-fwd', 'pr-in-back'));
    const apply = () => {
        prStep = n;
        steps.forEach(p => p.classList.toggle('hidden', Number(p.dataset.step) !== n));
        if (n === 4) fillPrReview();
        if (animate && target) {
            void target.offsetWidth;
            target.classList.add(dir === 'back' ? 'pr-in-back' : 'pr-in-fwd');
            setTimeout(() => target.classList.remove('pr-in-fwd', 'pr-in-back'), 400);
        }
    };
    const total = 4;
    document.querySelectorAll('#pr-progress .dot').forEach((d, i) => {
        d.classList.toggle('done', i + 1 < n);
        d.classList.toggle('active', i + 1 === n);
    });
    const titles = { 1: 'اختار التمرين', 2: 'الوزن والتكرارات', 3: 'فيديو الإثبات', 4: 'راجع وابعت' };
    const t = document.getElementById('pr-step-title');
    const c = document.getElementById('pr-step-count');
    const prog = document.getElementById('pr-progress-wrap');
    if (prog) prog.classList.toggle('hidden', n > total);
    if (t) t.textContent = titles[n] || '';
    if (c) c.textContent = n <= total ? `خطوة ${n} من ${total}` : '';
    if (animate) {
        [t, c].forEach(el => { if (el) { el.classList.remove('pr-t-in'); void el.offsetWidth; el.classList.add('pr-t-in'); } });
        prevEl.classList.add(dir === 'back' ? 'pr-out-back' : 'pr-out-fwd');
        prStepTimer = setTimeout(() => { prStepTimer = null; apply(); }, 170);
        prStep = n;
    } else {
        apply();
    }
}

function nextPrStep() {
    if (prStep === 1) {
        const id = document.getElementById('pr-exercise-select').value;
        if (!id) return showToast('اختار التمرين الأول', 'error');
    }
    if (prStep === 2) {
        const w = parseFloat(document.getElementById('pr-weight-input').value);
        const r = parseInt(document.getElementById('pr-reps-input').value, 10);
        if (!Number.isFinite(w) || w <= 0) return showToast('اكتب وزن صحيح', 'error');
        if (!Number.isFinite(r) || r <= 0) return showToast('اكتب عدد تكرارات صحيح', 'error');
    }
    if (prStep === 3) {
        const f = document.getElementById('video-upload-input');
        if (!f.files || f.files.length === 0) return showToast('اختار فيديو الإثبات الأول', 'error');
    }
    goPrStep(Math.min(4, prStep + 1), 'fwd');
}

function prevPrStep() {
    goPrStep(Math.max(1, prStep - 1), 'back');
}

function fillPrReview() {
    const select = document.getElementById('pr-exercise-select');
    const opt = select && select.options[select.selectedIndex];
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('pr-review-ex', opt ? opt.textContent : '—');
    set('pr-review-weight', document.getElementById('pr-weight-input').value || '—');
    set('pr-review-reps', document.getElementById('pr-reps-input').value || '—');
    const v = document.getElementById('pr-review-video');
    if (v && prVideoUrl) v.src = prVideoUrl;
}

function showPrDone() {
    document.querySelectorAll('#tab-record .pr-step').forEach(p => {
        p.classList.toggle('hidden', p.dataset.step !== 'done');
        p.classList.remove('pr-in-fwd', 'pr-in-back', 'pr-out-fwd', 'pr-out-back');
        if (p.dataset.step === 'done') { void p.offsetWidth; p.classList.add('pr-in-fwd'); setTimeout(() => p.classList.remove('pr-in-fwd'), 400); }
    });
    const prog = document.getElementById('pr-progress-wrap');
    if (prog) prog.classList.add('hidden');
    prStep = 5;
}

function resetPrWizardFields() {
    const w = document.getElementById('pr-weight-input'); if (w) w.value = '';
    const r = document.getElementById('pr-reps-input'); if (r) r.value = '';
    const f = document.getElementById('video-upload-input'); if (f) f.value = '';
    removeBigPanel();
    const z = document.getElementById('upload-zone'); if (z) z.classList.remove('selected', 'hidden');
    const t = document.getElementById('upload-status-title'); if (t) t.innerText = 'اضغط لاختيار فيديو التمرين من المعرض';
    const wrap = document.getElementById('pr-video-wrap'); if (wrap) wrap.classList.add('hidden');
    if (prVideoUrl) { URL.revokeObjectURL(prVideoUrl); prVideoUrl = null; }
}

function resetPrWizard() {
    resetPrWizardFields();
    resetPrPicker();
    const sel = document.getElementById('pr-exercise-select'); if (sel) sel.value = '';
    buildPrExerciseGrid();
    goPrStep(1);
}


// ==========================================
// 10. التحديات
// ==========================================
async function loadChallenges() {
    const list = document.getElementById('challenges-list');
    const emptyState = document.getElementById('challenges-empty-state');
    if (!list) return;

    try {
        const { data, error } = await supabaseClient
            .from('challenges')
            .select('id,title,description,starts_at,ends_at,profiles!challenges_created_by_fkey(full_name),challenge_participants(user_id)')
            .order('starts_at', { ascending: false })
            .limit(20);

        if (error) throw error;

        if (!data || data.length === 0) {
            list.innerHTML = '';
            if (emptyState) emptyState.style.display = 'block';
            return;
        }

        if (emptyState) emptyState.style.display = 'none';

        list.innerHTML = data
            .map(challenge => {
                const players = (challenge.challenge_participants || []).length;
                const creator = challenge.profiles ? challenge.profiles.full_name : 'عضو';
                return `
                    <div class="post-card">
                        <h4 class="author-name" style="margin-bottom:6px;">${escapeHtml(challenge.title)}</h4>
                        <p class="post-body" style="margin:6px 0;">${escapeHtml(challenge.description || '')}</p>
                        <p class="post-time">بدأه ${escapeHtml(creator)} • ${players} مشارك</p>
                    </div>`;
            })
            .join('');
    } catch (err) {
        console.error('Challenges Error:', err);
        if (emptyState) {
            emptyState.style.display = 'block';
        }
    }
}

// ==========================================
// 11. رفع الفيديو + حفظ الرقم (PR)
// ==========================================
function triggerVideoUpload() {
    document.getElementById('video-upload-input').click();
}

// ---------- تصغير الفيديو الكبير (canvas + MediaRecorder) ----------
const PR_MAX_BYTES = 50 * 1024 * 1024;
let prBigFile = null;
let prCompressing = false;
let prCompressCancel = false;

function fmtMB(b) { return (b / 1048576).toFixed(b >= 10485760 ? 0 : 1); }
function canCompressVideo() {
    return !!(window.MediaRecorder && HTMLCanvasElement.prototype.captureStream);
}
function removeBigPanel() {
    const p = document.getElementById('pr-big');
    if (p) p.remove();
    prBigFile = null;
}
function setBigMsg(txt, isErr) {
    const m = document.getElementById('pr-big-msg');
    if (m) { m.textContent = txt; m.classList.toggle('err', !!isErr); }
}

function showBigVideoPanel(file) {
    const zone = document.getElementById('upload-zone');
    if (!zone) return;
    removeBigPanel();
    prBigFile = file;
    const p = document.createElement('div');
    p.id = 'pr-big';
    p.className = 'pr-big';
    const canAuto = canCompressVideo();
    p.innerHTML = `
        <div class="pr-big-t">الفيديو ${fmtMB(file.size)} ميجا، والحد الأقصى 50 ميجا</div>
        <ul class="pr-big-tips">
            <li>صوّر بجودة 1080p و30 فريم بدل 4K أو 60 فريم، الملف بيصغر 3 لـ5 مرات.</li>
            <li>خليه على الرفعة نفسها بس، 10 لـ20 ثانية كفاية.</li>
            ${canAuto ? '<li>أو سيب التطبيق يصغّره لك (بياخد وقت قد مدة الفيديو تقريبًا).</li>' : '<li>المتصفح ده مش بيدعم التصغير التلقائي.</li>'}
        </ul>
        ${canAuto ? '<button type="button" id="pr-compress-btn" class="btn-primary-block" onclick="startPrCompress()">صغّر تلقائياً</button>' : ''}
        <div id="pr-prog" class="pr-prog hidden">
            <div class="pr-prog-bar"><i id="pr-prog-fill"></i></div>
            <div class="pr-prog-row"><small id="pr-prog-txt">0%</small><button type="button" class="btn-ghost sm" onclick="cancelPrCompress()">إلغاء</button></div>
        </div>
        <div id="pr-big-msg" class="pr-big-msg"></div>`;
    zone.parentNode.insertBefore(p, zone.nextSibling);
}

function cancelPrCompress() { prCompressCancel = true; }

async function startPrCompress() {
    const file = prBigFile;
    if (!file || prCompressing) return;
    if (!canCompressVideo()) { setBigMsg('المتصفح ده مش بيدعم التصغير. اتبع النصايح اللي فوق.', true); return; }
    prCompressing = true;
    prCompressCancel = false;
    const btn = document.getElementById('pr-compress-btn');
    const prog = document.getElementById('pr-prog');
    const fill = document.getElementById('pr-prog-fill');
    const txt = document.getElementById('pr-prog-txt');
    if (btn) btn.classList.add('hidden');
    if (prog) prog.classList.remove('hidden');
    setBigMsg('سيب الشاشة مفتوحة لحد ما يخلص، ومتقفلش التطبيق.', false);
    let url = null, v = null, ac = null, rec = null, stream = null, timer = null;
    try {
        url = URL.createObjectURL(file);
        v = document.createElement('video');
        v.playsInline = true;
        v.preload = 'auto';
        v.src = url;
        await new Promise((res, rej) => { v.onloadedmetadata = res; v.onerror = () => rej(new Error('meta')); });
        const dur = v.duration;
        if (!isFinite(dur) || dur <= 0 || !v.videoWidth) throw new Error('meta');
        const sw = v.videoWidth, sh = v.videoHeight;
        const scale = Math.min(1, 1280 / Math.max(sw, sh), 720 / Math.min(sw, sh));
        const even = n => Math.max(2, Math.round(n / 2) * 2);
        const w = even(sw * scale), h = even(sh * scale);
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        const ctx = canvas.getContext('2d');
        stream = canvas.captureStream(30);
        try {
            const AC = window.AudioContext || window.webkitAudioContext;
            ac = new AC();
            const srcNode = ac.createMediaElementSource(v);
            const dest = ac.createMediaStreamDestination();
            srcNode.connect(dest);
            dest.stream.getAudioTracks().forEach(t => stream.addTrack(t));
            if (ac.state === 'suspended') await ac.resume();
        } catch (e) { /* من غير صوت */ }
        const cands = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
        const mime = cands.find(m => MediaRecorder.isTypeSupported(m)) || '';
        const targetBytes = 40 * 1024 * 1024;
        const vbps = Math.max(500000, Math.min(2500000, Math.floor(targetBytes * 8 / dur) - 96000));
        const opts = { videoBitsPerSecond: vbps, audioBitsPerSecond: 96000 };
        if (mime) opts.mimeType = mime;
        rec = new MediaRecorder(stream, opts);
        const chunks = [];
        rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
        const stopped = new Promise(res => { rec.onstop = res; });
        const ended = new Promise((res, rej) => { v.onended = res; v.onerror = () => rej(new Error('play')); });
        rec.start(1000);
        try { await v.play(); }
        catch (e) { v.muted = true; await v.play(); }
        let lastT = -1, lastMove = Date.now();
        await new Promise((resolve, reject) => {
            timer = setInterval(() => {
                if (prCompressCancel) { reject(new Error('cancel')); return; }
                try { ctx.drawImage(v, 0, 0, w, h); } catch (e) { /* فريم فاضي */ }
                const pct = Math.min(99, Math.floor(v.currentTime / dur * 100));
                if (fill) fill.style.width = pct + '%';
                if (txt) txt.textContent = pct + '%';
                if (v.currentTime !== lastT) { lastT = v.currentTime; lastMove = Date.now(); }
                else if (Date.now() - lastMove > 15000) reject(new Error('stall'));
                if (v.ended) resolve();
            }, 33);
            ended.then(resolve, reject);
        });
        clearInterval(timer); timer = null;
        ctx.drawImage(v, 0, 0, w, h);
        await new Promise(r => setTimeout(r, 300));
        rec.stop();
        await stopped;
        const baseType = (rec.mimeType || mime || 'video/webm').split(';')[0];
        const ext = baseType.includes('mp4') ? 'mp4' : 'webm';
        const base = (file.name || 'video').replace(/\.[^.]+$/, '');
        const out = new File(chunks, base + '-small.' + ext, { type: baseType });
        if (!out.size) throw new Error('empty');
        if (out.size >= PR_MAX_BYTES) {
            setBigMsg('بعد التصغير لسه ' + fmtMB(out.size) + ' ميجا، أكبر من 50. قصّر الفيديو وجرب تاني.', true);
            return;
        }
        const input = document.getElementById('video-upload-input');
        const dt = new DataTransfer();
        dt.items.add(out);
        input.files = dt.files;
        if (!input.files || input.files.length === 0) throw new Error('assign');
        removeBigPanel();
        handleVideoSelected(input);
        showToast('الفيديو بقى ' + fmtMB(out.size) + ' ميجا ✓', 'success');
    } catch (err) {
        console.error('Compress Error:', err);
        if (err && err.message === 'cancel') setBigMsg('اتلغى التصغير. تقدر تختار فيديو تاني أو تحاول تاني.', false);
        else setBigMsg('مقدرتش أصغّر الفيديو على الموبايل ده. اتبع النصايح اللي فوق وجرب فيديو أصغر.', true);
    } finally {
        if (timer) clearInterval(timer);
        try { if (rec && rec.state !== 'inactive') rec.stop(); } catch (e) { /* خلاص */ }
        try { if (stream) stream.getTracks().forEach(t => t.stop()); } catch (e) { /* خلاص */ }
        try { if (v) { v.pause(); v.removeAttribute('src'); v.load(); } } catch (e) { /* خلاص */ }
        try { if (ac) ac.close(); } catch (e) { /* خلاص */ }
        if (url) URL.revokeObjectURL(url);
        prCompressing = false;
        const pg = document.getElementById('pr-prog'); if (pg) pg.classList.add('hidden');
        const b2 = document.getElementById('pr-compress-btn'); if (b2) b2.classList.remove('hidden');
    }
}

function handleVideoSelected(input) {
    const dropzone = document.getElementById('upload-zone');
    const statusTitle = document.getElementById('upload-status-title');

    if (!input.files || input.files.length === 0) return;

    const file = input.files[0];
    const maxBytes = PR_MAX_BYTES;

    if (!file.type.startsWith('video/')) {
        showToast('الملف لازم يكون فيديو', 'error');
        input.value = '';
        return;
    }

    if (file.size > maxBytes) {
        input.value = '';
        showToast('الفيديو أكبر من 50 ميجا', 'error');
        showBigVideoPanel(file);
        return;
    }
    removeBigPanel();

    dropzone.classList.add('selected');
    statusTitle.innerText = 'تم اختيار: ' + file.name;
    if (prVideoUrl) URL.revokeObjectURL(prVideoUrl);
    prVideoUrl = URL.createObjectURL(file);
    const pv = document.getElementById('pr-video-preview');
    const pw = document.getElementById('pr-video-wrap');
    if (pv && pw) { pv.src = prVideoUrl; pw.classList.remove('hidden'); }
    dropzone.classList.add('hidden');
}

// بيرفع الفيديو على Supabase Storage ويرجع الرابط
async function uploadPrVideo(file) {
    const extension = (file.name.split('.').pop() || 'mp4').toLowerCase().replace(/[^a-z0-9]/g, '');
    // الفولدر الأول لازم يكون رقم المستخدم (قاعدة الـ Storage)
    const path = `${currentUser.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension}`;

    const { error } = await supabaseClient.storage
        .from('pr-videos')
        .upload(path, file, {
            cacheControl: '3600',
            upsert: false,
            contentType: file.type || 'video/mp4'
        });

    if (error) throw new Error('مش قادر أرفع الفيديو: ' + error.message);

    const { data } = supabaseClient.storage.from('pr-videos').getPublicUrl(path);
    if (!data || !data.publicUrl) throw new Error('مش قادر أجيب رابط الفيديو');

    return data.publicUrl;
}

async function handlePRSubmit(e) {
    e.preventDefault();
    if (prStep !== 4) return;

    const weightVal = parseFloat(document.getElementById('pr-weight-input').value);
    const repsVal = parseInt(document.getElementById('pr-reps-input').value, 10);
    const exerciseId = document.getElementById('pr-exercise-select').value;
    const fileInput = document.getElementById('video-upload-input');
    const submitBtn = e.target.querySelector('button[type="submit"]');

    if (!exerciseId) return showToast('اختار التمرين الأول', 'error');
    if (!Number.isFinite(weightVal) || weightVal <= 0) return showToast('يرجى إدخال وزن صحيح', 'error');
    if (!Number.isFinite(repsVal) || repsVal <= 0) return showToast('يرجى إدخال عدد تكرارات صحيح', 'error');
    if (!fileInput.files || fileInput.files.length === 0) return showToast('يجب اختيار فيديو التوثيق أولاً', 'error');

    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerText = 'بترفع الفيديو...';
    }

    try {
        // 1) الفيديو الأول
        const videoUrl = await uploadPrVideo(fileInput.files[0]);

        if (submitBtn) submitBtn.innerText = 'بيتحفظ...';

        // 2) بعدها السجل، ومعاه التكرارات والفيديو
        const { error } = await supabaseClient.from('records').insert({
            user_id: currentUser.id,
            exercise_id: exerciseId,
            weight_kg: weightVal,
            reps: repsVal,
            video_url: videoUrl
            // verification_status بتاخد 'pending' لوحدها
        });

        if (error) throw error;

        // 3) حدّث الفيد والبروفايل والترتيب
        await Promise.all([loadFeed(), loadProfileStats()]);
        await loadAthleteSections('athlete-sections', currentUser.id, userProfile, true);
        await loadLeaderboard(currentSelectedExerciseId);
        resetPrWizardFields();
        resetPrPicker();
        buildPrExerciseGrid();
        showPrDone();
        showToast('تم رفع الفيديو وحفظ الرقم');
    } catch (error) {
        console.error('PR Submit Error:', error);
        showToast('مشكلة في حفظ الرقم: ' + error.message, 'error');
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerText = 'إرسال للمراجعة';
        }
    }
}

// ==========================================
// 11ب. صور البروفايل (قص + تكبير + رفع)
// ==========================================
const AVATAR_VIEW = 280;     // حجم دايرة القص على الشاشة
const AVATAR_OUT = 512;      // حجم الصورة اللي بتتحفظ
const crop = { img: null, scale: 1, minScale: 1, x: 0, y: 0, dragging: false, lastX: 0, lastY: 0 };

function triggerAvatarPick() {
    const input = document.getElementById('avatar-file-input');
    if (input) { input.value = ''; input.click(); }
}

function onAvatarFilePicked(input) {
    const file = input.files && input.files[0];
    if (!file) return;
    if (!/^image\//.test(file.type)) {
        showToast('اختار صورة بس', 'error');
        return;
    }
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
        crop.img = img;
        crop.minScale = Math.max(AVATAR_VIEW / img.naturalWidth, AVATAR_VIEW / img.naturalHeight);
        crop.scale = crop.minScale;
        crop.x = (AVATAR_VIEW - img.naturalWidth * crop.scale) / 2;
        crop.y = (AVATAR_VIEW - img.naturalHeight * crop.scale) / 2;
        const slider = document.getElementById('avatar-zoom');
        if (slider) slider.value = 1;
        document.getElementById('avatar-crop-modal').classList.remove('hidden');
        liftrBackPush('avatar-crop', closeAvatarCrop);
        drawCrop();
        URL.revokeObjectURL(url);
    };
    img.onerror = () => {
        showToast('مش قادر أفتح الصورة دي', 'error');
        URL.revokeObjectURL(url);
    };
    img.src = url;
}

function clampCrop() {
    const w = crop.img.naturalWidth * crop.scale;
    const h = crop.img.naturalHeight * crop.scale;
    crop.x = Math.min(0, Math.max(AVATAR_VIEW - w, crop.x));
    crop.y = Math.min(0, Math.max(AVATAR_VIEW - h, crop.y));
}

function drawCrop() {
    const canvas = document.getElementById('avatar-crop-canvas');
    if (!canvas || !crop.img) return;
    clampCrop();
    const ctx = canvas.getContext('2d');
    ctx.clearRect(0, 0, AVATAR_VIEW, AVATAR_VIEW);
    ctx.drawImage(crop.img, crop.x, crop.y, crop.img.naturalWidth * crop.scale, crop.img.naturalHeight * crop.scale);
}

function onAvatarZoom(value) {
    if (!crop.img) return;
    const centerX = (AVATAR_VIEW / 2 - crop.x) / crop.scale;
    const centerY = (AVATAR_VIEW / 2 - crop.y) / crop.scale;
    crop.scale = crop.minScale * Number(value);
    crop.x = AVATAR_VIEW / 2 - centerX * crop.scale;
    crop.y = AVATAR_VIEW / 2 - centerY * crop.scale;
    drawCrop();
}

function setupAvatarCropEvents() {
    const canvas = document.getElementById('avatar-crop-canvas');
    if (!canvas || canvas.dataset.ready) return;
    canvas.dataset.ready = '1';
    canvas.addEventListener('pointerdown', (e) => {
        crop.dragging = true;
        crop.lastX = e.clientX;
        crop.lastY = e.clientY;
        canvas.setPointerCapture(e.pointerId);
    });
    canvas.addEventListener('pointermove', (e) => {
        if (!crop.dragging || !crop.img) return;
        crop.x += e.clientX - crop.lastX;
        crop.y += e.clientY - crop.lastY;
        crop.lastX = e.clientX;
        crop.lastY = e.clientY;
        drawCrop();
    });
    const stop = () => { crop.dragging = false; };
    canvas.addEventListener('pointerup', stop);
    canvas.addEventListener('pointercancel', stop);
}

function closeAvatarCrop() {
    document.getElementById('avatar-crop-modal').classList.add('hidden');
    liftrBackPop('avatar-crop');
    crop.img = null;
}

async function saveAvatar() {
    if (!crop.img || !currentUser) return;
    const btn = document.getElementById('avatar-save-btn');
    btn.disabled = true;
    btn.innerText = 'بيترفع...';
    try {
        const out = document.createElement('canvas');
        out.width = AVATAR_OUT;
        out.height = AVATAR_OUT;
        const f = AVATAR_OUT / AVATAR_VIEW;
        out.getContext('2d').drawImage(
            crop.img,
            crop.x * f, crop.y * f,
            crop.img.naturalWidth * crop.scale * f, crop.img.naturalHeight * crop.scale * f
        );
        const blob = await new Promise(resolve => out.toBlob(resolve, 'image/jpeg', 0.9));
        if (!blob) throw new Error('فشل تجهيز الصورة');

        const path = `${currentUser.id}/avatar.jpg`;
        const { error: upError } = await supabaseClient.storage
            .from('avatars')
            .upload(path, blob, { upsert: true, contentType: 'image/jpeg', cacheControl: '3600' });
        if (upError) throw upError;

        const { data: pub } = supabaseClient.storage.from('avatars').getPublicUrl(path);
        const newUrl = `${pub.publicUrl}?v=${Date.now()}`;

        const { data, error } = await supabaseClient
            .from('profiles')
            .update({ avatar_url: newUrl })
            .eq('id', currentUser.id)
            .select()
            .single();
        if (error) throw error;

        userProfile = data;
        updateProfileUI();
        closeAvatarCrop();
        showToast('اتغيرت صورتك! 🔥');
        loadLeaderboard(currentSelectedExerciseId);
    } catch (err) {
        console.error('Avatar Error:', err);
        showToast('مش قادر أرفع الصورة: ' + err.message, 'error');
    } finally {
        btn.disabled = false;
        btn.innerText = 'حفظ الصورة';
    }
}

// ==========================================
// 12. البحث عن أصدقاء + بروفايل شخص تاني
// ==========================================
let searchTimer = null;

function handleSearch() {
    if (searchTimer) clearTimeout(searchTimer);
    searchTimer = setTimeout(runUserSearch, 350);
}

async function runUserSearch() {
    const input = document.getElementById('search-user-input');
    const box = document.getElementById('search-results');
    const main = document.getElementById('leaderboard-main');
    if (!input || !box || !main) return;

    const term = input.value.trim();
    if (term.length < 2) {
        box.innerHTML = '';
        box.classList.add('hidden');
        main.classList.remove('hidden');
        return;
    }

    main.classList.add('hidden');
    box.classList.remove('hidden');
    box.innerHTML = '<div class="search-note">بيدور...</div>';

    try {
        // بنشيل % و _ عشان اللي بيكتبه يتعامل كنص عادي
        const safeTerm = term.replace(/[%_\\]/g, ' ');
        const { data, error } = await supabaseClient
            .from('profiles')
            .select('id, full_name, is_verified, gym_name, avatar_url' + presCols())
            .ilike('full_name', `%${safeTerm}%`)
            .neq('id', currentUser.id)
            .limit(20);
        if (error) throw error;

        if (!data || data.length === 0) {
            box.innerHTML = '<div class="search-note">مفيش حد بالاسم ده</div>';
            return;
        }
        box.innerHTML = data
            .map(p => `
                <div class="list-card clickable" onclick="openUserProfile('${escapeHtml(p.id)}')">
                    <div class="list-left">
                        <div class="mini-avatar">${avatarInner(p.avatar_url, p.full_name)}</div>
                        <div class="user-meta">
                            <h4>${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</h4>
                            <p>${escapeHtml(p.gym_name || 'بدون جيم')}${presenceHtml(p) ? ' • ' + presenceHtml(p) : ''}</p>
                        </div>
                    </div>
                    <span class="search-arrow">‹</span>
                </div>`)
            .join('');
    } catch (err) {
        console.error('Search Error:', err);
        box.innerHTML = `<div class="search-note">مشكلة في البحث: ${escapeHtml(err.message)}</div>`;
    }
}

// ==========================================
// ناس ممكن تعرفهم: نفس الجيم الأول، وبعدين الأحدث تسجيلاً
// (من غير نفسك ومن غير اللي بتتابعهم أو بعتلهم طلب)
// ==========================================
async function loadSuggestions() {
    const box = document.getElementById('suggestions-box');
    if (!box || !currentUser) return;
    try {
        const [peopleRes, followsRes] = await Promise.all([
            supabaseClient.from('profiles')
                .select('id, full_name, is_verified, gym_name, avatar_url, created_at')
                .neq('id', currentUser.id)
                .order('created_at', { ascending: false })
                .limit(60),
            supabaseClient.from('follows')
                .select('following_id')
                .eq('follower_id', currentUser.id)
        ]);
        if (peopleRes.error) throw peopleRes.error;
        const skip = new Set((followsRes.data || []).map(f => f.following_id));
        const myGym = ((userProfile && userProfile.gym_name) || '').trim().toLowerCase();
        const list = (peopleRes.data || []).filter(p => !skip.has(p.id));
        const sameGym = p => !!myGym && (p.gym_name || '').trim().toLowerCase() === myGym;
        list.sort((a, b) => Number(sameGym(b)) - Number(sameGym(a)));
        const top = list.slice(0, 8);

        if (top.length === 0) {
            box.innerHTML = '';
            box.classList.add('hidden');
            return;
        }
        box.innerHTML = `
            <div class="section-header"><h3>ناس ممكن تعرفهم</h3></div>
            <div class="suggest-row">
                ${top.map(p => `
                    <div class="suggest-card" onclick="openUserProfile('${escapeHtml(p.id)}')">
                        <div class="mini-avatar">${avatarInner(p.avatar_url, p.full_name)}</div>
                        <h4>${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</h4>
                        <p>${escapeHtml(p.gym_name || 'بدون جيم')}</p>
                        ${sameGym(p) ? '<span class="suggest-tag">نفس الجيم</span>' : ''}
                    </div>`).join('')}
            </div>`;
        box.classList.remove('hidden');
    } catch (err) {
        console.error('Suggestions Error:', err);
        box.classList.add('hidden');
    }
}

let viewedUserId = null;

async function openUserProfile(userId) {
    if (!currentUser || !userId) return;
    if (userId === currentUser.id) {
        closeUserProfile();
        switchTab('nav-profile', 'tab-profile');
        return;
    }
    viewedUserId = userId;
    const modal = document.getElementById('user-profile-modal');
    const body = document.getElementById('user-profile-body');
    modal.classList.remove('hidden');
    liftrBackPush('user-profile', closeUserProfile);
    body.innerHTML = '<div class="search-note">بيحمّل...</div>';

    try {
        const [profileRes, followersRes, followingRes, recordsRes, relRes] = await Promise.all([
            supabaseClient.from('profiles')
                .select('id, full_name, is_verified, gym_name, bio, body_weight, height, training_experience, avatar_url' + presCols())
                .eq('id', userId).maybeSingle(),
            supabaseClient.from('follows').select('*', { count: 'exact', head: true })
                .eq('following_id', userId).eq('status', 'accepted'),
            supabaseClient.from('follows').select('*', { count: 'exact', head: true })
                .eq('follower_id', userId).eq('status', 'accepted'),
            supabaseClient.from('records')
                .select('id,weight_kg,reps,created_at,exercises!records_exercise_id_fkey(name)')
                .eq('user_id', userId).eq('verification_status', 'approved')
                .order('weight_kg', { ascending: false }).limit(20),
            supabaseClient.from('follows').select('status')
                .eq('follower_id', currentUser.id).eq('following_id', userId).maybeSingle()
        ]);
        if (profileRes.error) throw profileRes.error;
        const p = profileRes.data;
        if (!p) throw new Error('البروفايل مش موجود');

        const records = recordsRes.data || [];
        body.innerHTML = `
            <div class="profile-header-card side uv-card">
                <div class="ph-row">
                    <div class="profile-avatar-wrapper"><div class="profile-avatar-lg">${avatarInner(p.avatar_url, p.full_name)}</div></div>
                    <div class="ph-text">
                        <h3 class="profile-name">${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</h3>
                        <div class="profile-gym-banner${p.gym_name ? '' : ' empty'}">${icon('pin', 17)}<span>${escapeHtml(p.gym_name || 'بدون جيم')}</span></div>
                        ${presenceHtml(p) ? `<p class="ph-presence">${presenceHtml(p)}</p>` : ''}
                    </div>
                </div>
                ${p.bio ? `<p class="profile-bio">${escapeHtml(p.bio)}</p>` : ''}
            
                <div id="msg-btn-area" class="uv-follow"></div>
                <div id="follow-btn-area" class="uv-follow"></div>
            <div class="stats-grid social-stats">
                <div class="stat-card clickable" onclick="openFollowList('${escapeHtml(p.id)}', 'followers')"><div class="val">${followersRes.count || 0}</div><div class="lbl">متابعون</div></div>
                <div class="stat-card clickable" onclick="openFollowList('${escapeHtml(p.id)}', 'following')"><div class="val">${followingRes.count || 0}</div><div class="lbl">يتابع</div></div>
                <div class="stat-card"><div class="val">${records.length}</div><div class="lbl">إنجاز معتمد</div></div>
            </div>
            </div>
            <div class="section-header"><h3>البيانات البدنية</h3></div>
            <div class="phys-grid">${physTilesHtml(p)}</div>
            ${(userProfile && userProfile.role === 'admin') ? `<button id="verify-btn" class="btn-edit-profile" style="width:100%;margin-top:10px;" onclick="toggleVerified('${escapeHtml(p.id)}', ${p.is_verified ? 'false' : 'true'})">${p.is_verified ? '✕ شيل التوثيق من الحساب' : '✓ وثّق الحساب'}</button>` : ''}
            <div id="user-athlete-sections"></div>`;
        loadAthleteSections('user-athlete-sections', p.id, p, false);
        renderFollowButton(relRes.data ? relRes.data.status : null);
        renderMsgButton(p.id);
    } catch (err) {
        console.error('User Profile Error:', err);
        body.innerHTML = `<div class="search-note">مش قادر أفتح البروفايل: ${escapeHtml(err.message)}</div>`;
    }
}

async function toggleVerified(userId, value) {
    if (!userProfile || userProfile.role !== 'admin') return;
    try {
        const { data, error } = await supabaseClient
            .from('profiles')
            .update({ is_verified: value })
            .eq('id', userId)
            .select('id, is_verified');
        if (error) throw error;
        if (!data || data.length === 0 || data[0].is_verified !== value) throw new Error('الداتابيز رفضت التغيير');
        showToast(value ? 'تم توثيق الحساب ✓' : 'تم شيل التوثيق', value ? 'success' : 'info');
        await openUserProfile(userId);
        loadFeed();
    } catch (err) {
        console.error('Verify Error:', err);
        showToast('مش قادر أغيّر التوثيق: ' + err.message, 'error');
    }
}

function closeUserProfile() {
    document.getElementById('user-profile-modal').classList.add('hidden');
    liftrBackPop('user-profile');
    viewedUserId = null;
    loadSuggestions();
}

function keepScrollPos(fn) {
    const sc = [];
    let el = document.getElementById('user-profile-body');
    while (el) {
        if (el.scrollTop > 0) sc.push([el, el.scrollTop]);
        el = el.parentElement;
    }
    const wy = window.scrollY;
    fn();
    const restore = () => { sc.forEach(([e, t]) => { e.scrollTop = t; }); if (window.scrollY !== wy) window.scrollTo(0, wy); };
    restore();
    requestAnimationFrame(restore);
}

function renderFollowButton(status) {
    const area = document.getElementById('follow-btn-area');
    if (!area) return;
    keepScrollPos(() => renderFollowButtonInner(area, status));
}

function renderFollowButtonInner(area, status) {
    if (status === 'accepted') {
        area.innerHTML = '<button class="btn-follow-toggle following" onclick="unfollowUser()">✓ بتتابعه (إلغاء المتابعة)</button>';
    } else if (status === 'pending') {
        area.innerHTML = '<button class="btn-follow-toggle following" onclick="unfollowUser()">⏳ تم إرسال الطلب (إلغاء)</button>';
    } else {
        area.innerHTML = '<button class="btn-primary-block" onclick="sendFollowRequest()">طلب متابعة</button>';
    }
}

async function sendFollowRequest() {
    if (!viewedUserId) return;
    try {
        const { error } = await supabaseClient
            .from('follows')
            .insert({ follower_id: currentUser.id, following_id: viewedUserId, status: 'pending' });
        if (error) throw error;
        renderFollowButton('pending');
        showToast('اتبعت طلب المتابعة 👍');
    } catch (err) {
        console.error('Follow Error:', err);
        showToast('مش قادر أبعت الطلب: ' + err.message, 'error');
    }
}

async function unfollowUser() {
    if (!viewedUserId) return;
    try {
        const { error } = await supabaseClient
            .from('follows')
            .delete()
            .eq('follower_id', currentUser.id)
            .eq('following_id', viewedUserId);
        if (error) throw error;
        renderFollowButton(null);
        loadProfileStats();
        showToast('تم', 'info');
    } catch (err) {
        console.error('Unfollow Error:', err);
        showToast('مش قادر أنفذ: ' + err.message, 'error');
    }
}

// ==========================================
// 12ب. قايمة المتابعين / اللي بيتابعهم (المقبول بس)
// ==========================================
async function openFollowList(userId, kind) {
    if (!userId) return;
    const modal = document.getElementById('follow-list-modal');
    const body = document.getElementById('follow-list-body');
    const title = document.getElementById('follow-list-title');
    const isFollowers = kind === 'followers';
    title.innerText = isFollowers ? 'المتابعون' : 'يتابع';
    modal.classList.remove('hidden');
    liftrBackPush('follow-list', closeFollowList);
    body.innerHTML = '<div class="search-note">بيحمّل...</div>';

    try {
        // متابعون: الناس اللي بيتابعوه (follower). يتابع: الناس اللي هو بيتابعهم (following)
        const personCol = isFollowers ? 'follower_id' : 'following_id';
        const ownerCol = isFollowers ? 'following_id' : 'follower_id';
        const fk = isFollowers ? 'follows_follower_id_fkey' : 'follows_following_id_fkey';

        const { data, error } = await supabaseClient
            .from('follows')
            .select(`${personCol}, created_at, profiles!${fk}(full_name, is_verified, gym_name, avatar_url${presCols()})`)
            .eq(ownerCol, userId)
            .eq('status', 'accepted')
            .order('created_at', { ascending: false })
            .limit(100);
        if (error) throw error;

        if (!data || data.length === 0) {
            body.innerHTML = `<div class="search-note">${isFollowers ? 'مفيش متابعين لسه' : 'مش بيتابع حد لسه'}</div>`;
            return;
        }
        body.innerHTML = data
            .map(row => {
                const p = row.profiles || {};
                const id = row[personCol];
                return `
                    <div class="list-card clickable" style="margin-bottom:8px;" onclick="openFromFollowList('${escapeHtml(id)}')">
                        <div class="list-left">
                            <div class="mini-avatar">${avatarInner(p.avatar_url, p.full_name)}</div>
                            <div class="user-meta">
                                <h4>${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</h4>
                                <p>${escapeHtml(p.gym_name || 'بدون جيم')}${presenceHtml(p) ? ' • ' + presenceHtml(p) : ''}</p>
                            </div>
                        </div>
                        <span class="search-arrow">‹</span>
                    </div>`;
            })
            .join('');
    } catch (err) {
        console.error('Follow List Error:', err);
        body.innerHTML = `<div class="search-note">مش قادر أجيب القايمة: ${escapeHtml(err.message)}</div>`;
    }
}

function closeFollowList() {
    document.getElementById('follow-list-modal').classList.add('hidden');
    liftrBackPop('follow-list');
}

function openFromFollowList(userId) {
    closeFollowList();
    openUserProfile(userId);
}

// ==========================================
// 13. جرس الإشعارات (طلبات المتابعة + نتيجة مراجعة أرقامك)
// ==========================================
let bellTimer = null;

function seenKey() { return 'liftr_notif_seen_' + (currentUser ? currentUser.id : ''); }

async function fetchNotifications() {
    const [reqRes, recRes] = await Promise.all([
        supabaseClient.from('follows')
            .select('follower_id, created_at, profiles!follows_follower_id_fkey(full_name, is_verified, gym_name, avatar_url)')
            .eq('following_id', currentUser.id).eq('status', 'pending')
            .order('created_at', { ascending: false }).limit(30),
        supabaseClient.from('records')
            .select('id, weight_kg, reps, verification_status, reviewed_at, exercises!records_exercise_id_fkey(name)')
            .eq('user_id', currentUser.id).in('verification_status', ['approved', 'rejected'])
            .not('reviewed_at', 'is', null)
            .order('reviewed_at', { ascending: false }).limit(10)
    ]);
    if (reqRes.error) throw reqRes.error;
    if (recRes.error) throw recRes.error;

    // إعجابات على أرقامه (لو جدول post_likes مش موجود، نتجاهلها من غير ما نبوّظ باقي الإشعارات)
    let likeRows = [];
    if (likesAvailable) {
        try {
            const likeRes = await supabaseClient.from('post_likes')
                .select('record_id, user_id, created_at, profiles!post_likes_user_id_fkey(full_name, is_verified, avatar_url), records!inner(user_id, weight_kg, reps, exercises!records_exercise_id_fkey(name))')
                .eq('records.user_id', currentUser.id)
                .neq('user_id', currentUser.id)
                .order('created_at', { ascending: false }).limit(15);
            if (likeRes.error) throw likeRes.error;
            likeRows = likeRes.data || [];
        } catch (e) {
            console.error('Likes Notif Error:', e);
        }
    }
    // توثيق الحساب (علامة الصح الزرقاء): إشعار مرة واحدة على كل جهاز
    let verifiedNew = false;
    try {
        const vr = await supabaseClient.from('profiles').select('is_verified').eq('id', currentUser.id).maybeSingle();
        verifiedNew = !!(vr.data && vr.data.is_verified) && !localStorage.getItem('liftr_verified_seen_' + currentUser.id);
    } catch (e) {
        console.error('Verified Notif Error:', e);
    }
    return { requests: reqRes.data || [], reviews: recRes.data || [], likes: likeRows, verifiedNew };
}

async function refreshBell() {
    if (!currentUser) return;
    try {
        const { requests, reviews, likes, verifiedNew } = await fetchNotifications();
        const seen = Number(localStorage.getItem(seenKey()) || 0);
        const newReviews = reviews.filter(r => new Date(r.reviewed_at).getTime() > seen).length;
        const newLikes = likes.filter(l => new Date(l.created_at).getTime() > seen).length;
        setCountBadge('bell-dot', requests.length + newReviews + newLikes + (verifiedNew ? 1 : 0), true);
        refreshAdminBadge();
    } catch (err) {
        console.error('Bell Error:', err);
    }
}

function startBell() {
    if (bellTimer) clearInterval(bellTimer);
    refreshBell();
    bellTimer = setInterval(refreshBell, 60000);
}

function stopBell() {
    delete badgePrev['bell-dot'];
    if (bellTimer) clearInterval(bellTimer);
    bellTimer = null;
}

async function openNotifications() {
    const modal = document.getElementById('notif-modal');
    const list = document.getElementById('notif-list');
    modal.classList.remove('hidden');
    liftrBackPush('notif', closeNotifications);
    list.innerHTML = '<div class="search-note">بيحمّل...</div>';
    try {
        const { requests, reviews, likes, verifiedNew } = await fetchNotifications();
        localStorage.setItem(seenKey(), String(Date.now()));
        if (verifiedNew) localStorage.setItem('liftr_verified_seen_' + currentUser.id, '1');

        let html = '';
        if (verifiedNew) {
            html += `
                <div class="list-card notif-item">
                    <div class="user-meta">
                        <h4>تم توثيق حسابك ✓</h4>
                        <p>حسابك دلوقتي عليه علامة التوثيق الزرقاء</p>
                    </div>
                </div>`;
        }
        requests.forEach(r => {
            const p = r.profiles || {};
            html += `
                <div class="list-card notif-item">
                    <div class="list-left">
                        <div class="mini-avatar">${avatarInner(p.avatar_url, p.full_name)}</div>
                        <div class="user-meta">
                            <h4>${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</h4>
                            <p>عايز يتابعك • ${escapeHtml(timeAgo(r.created_at))}</p>
                        </div>
                    </div>
                    <div class="notif-actions">
                        <button class="notif-btn ok" onclick="respondFollow('${escapeHtml(r.follower_id)}', true)">قبول</button>
                        <button class="notif-btn no" onclick="respondFollow('${escapeHtml(r.follower_id)}', false)">رفض</button>
                    </div>
                </div>`;
        });
        reviews.forEach(r => {
            const ok = r.verification_status === 'approved';
            const name = r.exercises ? r.exercises.name : 'تمرين';
            html += `
                <div class="list-card notif-item">
                    <div class="user-meta">
                        <h4>${ok ? 'اتوثق رقمك' : 'اترفض رقمك'}</h4>
                        <p>${escapeHtml(name)} • ${escapeHtml(r.weight_kg)} كجم × ${escapeHtml(r.reps)} • ${escapeHtml(timeAgo(r.reviewed_at))}</p>
                    </div>
                </div>`;
        });
        likes.forEach(l => {
            const p = l.profiles || {};
            const rec = l.records || {};
            const exName = rec.exercises ? rec.exercises.name : 'تمرين';
            html += `
                <div class="list-card notif-item">
                    <div class="list-left">
                        <div class="mini-avatar">${avatarInner(p.avatar_url, p.full_name)}</div>
                        <div class="user-meta">
                            <h4>${escapeHtml(p.full_name || 'عضو')}${vBadge(p)} عمل إعجاب على رقمك</h4>
                            <p>${escapeHtml(exName)} • ${escapeHtml(rec.weight_kg)} كجم × ${escapeHtml(rec.reps)} • ${escapeHtml(timeAgo(l.created_at))}</p>
                        </div>
                    </div>
                </div>`;
        });
        list.innerHTML = html || '<div class="search-note">لا توجد إشعارات جديدة حالياً</div>';
        refreshBell();
    } catch (err) {
        console.error('Notifications Error:', err);
        list.innerHTML = `<div class="search-note">مش قادر أجيب الإشعارات: ${escapeHtml(err.message)}</div>`;
    }
}

function closeNotifications() {
    document.getElementById('notif-modal').classList.add('hidden');
    liftrBackPop('notif');
}

async function respondFollow(followerId, accept) {
    try {
        let error;
        if (accept) {
            ({ error } = await supabaseClient.from('follows')
                .update({ status: 'accepted' })
                .eq('follower_id', followerId).eq('following_id', currentUser.id));
        } else {
            ({ error } = await supabaseClient.from('follows')
                .delete()
                .eq('follower_id', followerId).eq('following_id', currentUser.id));
        }
        if (error) throw error;
        showToast(accept ? 'تم قبول الطلب ✅' : 'تم رفض الطلب', accept ? 'success' : 'info');
        await openNotifications();
        loadProfileStats();
    } catch (err) {
        console.error('Respond Error:', err);
        showToast('مش قادر أنفذ: ' + err.message, 'error');
    }
}

// ==========================================
// 14. الإشعارات (Toast)
// ==========================================
let toastTimer = null;

function showToast(msg, type = 'success') {
    const toast = document.getElementById('app-toast');
    if (!toast) return;

    toast.innerText = msg;
    toast.className = 'toast-box show' + (type === 'info' ? ' info' : '') + (type === 'error' ? ' error' : '');

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.className = 'toast-box'; }, 4000);
}


// ==========================================
// 15. شاشة الأدمن (مراجعة الأرقام)
// ==========================================
// الزرار بيظهر للأدمن بس. الحماية الحقيقية في RLS مش في الإخفاء.
function vBadge(p) {
    return (p && p.is_verified)
        ? ' <span class="v-badge" title="حساب موثق" aria-label="حساب موثق"><svg viewBox="0 0 24 24" width="14" height="14"><circle cx="12" cy="12" r="11" fill="#1D9BF0"/><path d="M7 12.5l3.3 3.3L17 9" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>'
        : '';
}

// عدّاد الأدمن: أرقام مستنية + شكاوي/اقتراحات جديدة + بلاغات مفتوحة
async function refreshAdminBadge() {
    if (!userProfile || userProfile.role !== 'admin') return;
    try {
        const cnt = async (q) => { const r = await q; return r.error ? 0 : (r.count || 0); };
        const [a, b, c] = await Promise.all([
            cnt(supabaseClient.from('records').select('id', { count: 'exact', head: true }).eq('verification_status', 'pending')),
            cnt(supabaseClient.from('feedback').select('id', { count: 'exact', head: true }).neq('status', 'done')),
            cnt(supabaseClient.from('dm_reports').select('id', { count: 'exact', head: true }).neq('status', 'done'))
        ]);
        const n = a + b + c;
        const btn = document.getElementById('admin-open-btn');
        if (btn) {
            let bd = document.getElementById('admin-count');
            if (!bd) { bd = document.createElement('span'); bd.id = 'admin-count'; bd.className = 'notification-dot hidden'; btn.appendChild(bd); }
            setCountBadge('admin-count', n);
        }
        const nav = document.getElementById('nav-profile');
        if (nav) {
            let nd = document.getElementById('nav-profile-dot');
            if (!nd) { nd = document.createElement('span'); nd.id = 'nav-profile-dot'; nd.className = 'notification-dot hidden'; nav.appendChild(nd); }
            nd.classList.toggle('hidden', n <= 0);
        }
    } catch (e) { console.error('Admin badge error:', e); }
}

function updateAdminUI() {
    const btn = document.getElementById('admin-open-btn');
    if (btn) btn.classList.toggle('hidden', userProfile.role !== 'admin');
}

function openAdminTab() {
    if (userProfile.role !== 'admin') return;
    liftrBackPush('admin', closeAdminTab);
    switchTab('nav-profile', 'tab-admin');
    loadAdminQueue();
}

function closeAdminTab() {
    switchTab('nav-profile', 'tab-profile');
}

async function loadAdminQueue() {
    refreshAdminBadge();
    loadAdminFeedback();
    loadAdminReports();
    const box = document.getElementById('admin-queue');
    if (!box) return;
    box.innerHTML = '<p class="admin-note">بجيب الأرقام...</p>';
    try {
        const { data, error } = await supabaseClient
            .from('records')
            .select('id,weight_kg,reps,video_url,created_at,exercises!records_exercise_id_fkey(name),profiles!records_user_id_fkey(full_name,gym_name)')
            .eq('verification_status', 'pending')
            .order('created_at', { ascending: true })
            .limit(50);
        if (error) throw error;

        if (!data || data.length === 0) {
            box.innerHTML = '<p class="admin-note">مفيش أرقام مستنية مراجعة</p>';
            return;
        }

        box.innerHTML = data.map(row => {
            const p = row.profiles || {};
            const ex = row.exercises ? row.exercises.name : 'تمرين';
            const url = safeUrl(row.video_url);
            const video = url
                ? `<video class="admin-video" controls playsinline preload="metadata" src="${escapeHtml(url)}"></video>`
                : '<p class="admin-note">مفيش فيديو</p>';
            return `
                <div class="post-card admin-card">
                    <h4 class="author-name">${escapeHtml(p.full_name || 'عضو')}${vBadge(p)} • ${escapeHtml(p.gym_name || 'بدون جيم')}</h4>
                    <p class="post-body"><strong>${escapeHtml(ex)}: ${escapeHtml(row.weight_kg)} KG × ${escapeHtml(row.reps)}</strong><br>${escapeHtml(timeAgo(row.created_at))}</p>
                    ${video}
                    <div class="admin-actions">
                        <button class="btn-primary-block" onclick="reviewRecord('${escapeHtml(row.id)}','approved')">✓ موافقة</button>
                        <button class="btn-primary-block admin-reject" onclick="reviewRecord('${escapeHtml(row.id)}','rejected')">✕ رفض</button>
                    </div>
                </div>`;
        }).join('');
    } catch (err) {
        console.error('Admin Queue Error:', err);
        box.innerHTML = `<p class="admin-note">مش قادر أجيب الأرقام: ${escapeHtml(err.message)}</p>`;
    }
}

async function reviewRecord(recordId, status) {
    if (userProfile.role !== 'admin') return;
    try {
        const { data, error } = await supabaseClient
            .from('records')
            .update({
                verification_status: status,
                reviewed_by: currentUser.id,
                reviewed_at: new Date().toISOString()
            })
            .eq('id', recordId)
            .eq('verification_status', 'pending')
            .select('id');
        if (error) throw error;
        if (!data || data.length === 0) throw new Error('الرقم ده اتراجع قبل كده أو مش متاح');

        showToast(status === 'approved' ? 'تمت الموافقة ✓' : 'تم الرفض', status === 'approved' ? 'success' : 'info');
        await loadAdminQueue();
        loadFeed();
        if (currentSelectedExerciseId) loadLeaderboard(currentSelectedExerciseId);
    } catch (err) {
        console.error('Review Error:', err);
        showToast('مش قادر أحفظ القرار: ' + err.message, 'error');
    }
}


// ==========================================
// 16. شكاوي واقتراحات
// ==========================================
const FB_KINDS = { complaint: 'شكوى', suggestion: 'اقتراح', bug: 'مشكلة في التطبيق' };
let fbKind = 'suggestion';

function openFeedback() {
    if (!currentUser) return;
    document.getElementById('fb-text').value = '';
    setFeedbackKind('suggestion');
    updateFeedbackCount();
    document.getElementById('fb-modal').classList.remove('hidden');
    liftrBackPush('fb', closeFeedback);
    setTimeout(() => { const t = document.getElementById('fb-text'); if (t) t.focus(); }, 50);
}

function closeFeedback() {
    document.getElementById('fb-modal').classList.add('hidden');
    liftrBackPop('fb');
}

function setFeedbackKind(kind) {
    fbKind = kind;
    document.querySelectorAll('#fb-kinds button').forEach(b => b.classList.toggle('on', b.dataset.kind === kind));
}

function updateFeedbackCount() {
    const t = document.getElementById('fb-text');
    document.getElementById('fb-count').innerText = t.value.length + ' / 1000';
}

async function submitFeedback() {
    if (!currentUser) return;
    const msg = document.getElementById('fb-text').value.trim();
    if (!msg) { showToast('اكتب رسالتك الأول', 'error'); return; }
    if (msg.length > 1000) { showToast('الرسالة أطول من 1000 حرف', 'error'); return; }
    const btn = document.getElementById('fb-send');
    btn.disabled = true;
    try {
        const { error } = await supabaseClient.from('feedback').insert({ kind: fbKind, message: msg });
        if (error) throw error;
        closeFeedback();
        showToast('وصلت رسالتك، شكرًا ليك ✓', 'success');
    } catch (err) {
        console.error('Feedback Error:', err);
        const m = String((err && err.message) || '');
        if (m.indexOf('rate_limit') !== -1) showToast('استنى دقيقة قبل ما تبعت رسالة تانية', 'error');
        else showToast('مش قادر أبعت الرسالة، جرب تاني', 'error');
    } finally {
        btn.disabled = false;
    }
}

async function loadAdminFeedback() {
    const box = document.getElementById('admin-feedback');
    if (!box || !userProfile || userProfile.role !== 'admin') return;
    box.innerHTML = '<p class="admin-note">بجيب الرسائل...</p>';
    try {
        const { data, error } = await supabaseClient
            .from('feedback')
            .select('id,user_id,kind,message,status,created_at')
            .order('created_at', { ascending: false })
            .limit(50);
        if (error) throw error;
        if (!data || data.length === 0) {
            box.innerHTML = '<p class="admin-note">مفيش شكاوي أو اقتراحات لسه</p>';
            return;
        }
        const ids = [...new Set(data.map(r => r.user_id))];
        const names = {};
        try {
            const { data: ps } = await supabaseClient.from('profiles').select('id,full_name,gym_name').in('id', ids);
            (ps || []).forEach(p => { names[p.id] = p; });
        } catch (e) { /* الاسم اختياري */ }
        box.innerHTML = data.map(r => {
            const p = names[r.user_id] || {};
            const done = r.status === 'done';
            return `
                <div class="post-card admin-card fb-item${done ? ' done' : ''}">
                    <div class="fb-meta"><span><span class="fb-kind">${escapeHtml(FB_KINDS[r.kind] || r.kind)}</span> • ${escapeHtml(p.full_name || 'عضو')}${p.gym_name ? ' • ' + escapeHtml(p.gym_name) : ''}</span><span>${escapeHtml(timeAgo(r.created_at))}</span></div>
                    <p class="fb-msg">${escapeHtml(r.message)}</p>
                    ${done ? '' : `<button class="btn-primary-block" onclick="markFeedbackDone('${escapeHtml(r.id)}')">تمت المراجعة</button>`}
                </div>`;
        }).join('');
    } catch (err) {
        console.error('Admin Feedback Error:', err);
        box.innerHTML = `<p class="admin-note">مش قادر أجيب الرسائل: ${escapeHtml(err.message)}</p>`;
    }
}

async function markFeedbackDone(id) {
    if (!userProfile || userProfile.role !== 'admin') return;
    try {
        const { error } = await supabaseClient.from('feedback').update({ status: 'done' }).eq('id', id);
        if (error) throw error;
        loadAdminFeedback();
        refreshAdminBadge();
    } catch (err) {
        showToast('مش قادر أحفظ: ' + err.message, 'error');
    }
}

// ==========================================
// 17. الرسائل بين اللاعبين + الإعدادات
// ==========================================
let dmPeer = null;
let dmView = null;            // null | 'list' | 'chat'
let dmChatTimer = null;
let dmBadgeTimer = null;
let dmHiddenAt = 0;
let dmReadAt = 0;
let dmRenderKey = '';
let dmLastRaw = [];
let dmSearchTimer = null;
let dmBusy = false;
let dmRx = {};
let dmRxSig = '';
// حذف الرسايل زي واتساب: مدة "حذف للجميع" بالساعات. لو غيّرت الرقم ده، غيّر كمان '48 hours' في ملف الـ SQL.
const DM_DELETE_WINDOW_H = 48;
let dmHiddenIds = {};   // رسايل متحذوفة "لدي" (مفتاحها message_id كنص)
let dmDelCols = true;   // هل عمود deleted_for_everyone_at موجود؟ (false لو الـ SQL لسه ما اتشغلش)

// ==========================================
// الرد على رسالة معينة زي واتساب (اسحب الرسالة، أو حددها واضغط سهم الرد)
// يحتاج عمود reply_to_id في جدول dm_messages (ملف الـ SQL)
// ==========================================
let dmReplyCols = true;  // هل عمود reply_to_id موجود؟ (false لو الـ SQL لسه ما اتشغلش)
let dmReply = null;      // { id, peer, name, snippet }
const DM_REPLY_ICO = '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 6 6v3"/></svg>';

function dmSnippet(o) {
    if (!o) return 'رسالة';
    if (o.deleted_for_everyone_at) return '🚫 تم حذف هذه الرسالة';
    if (o.voice_path) return '🎤 رسالة صوتية' + (Number(o.voice_secs) ? ' ' + dmFmtDur(Number(o.voice_secs)) : '');
    const t = String(o.body || '').replace(/\s+/g, ' ').trim();
    return t.length > 80 ? t.slice(0, 80) + '…' : t;
}

function dmReplyName(o) {
    if (currentUser && o.sender_id === currentUser.id) return 'أنت';
    return (dmPeer && dmPeer.full_name) || 'اللاعب';
}

function dmQuoteHtml(m) {
    if (!dmReplyCols || !m.reply_to_id) return '';
    const o = (dmLastRaw || []).find(x => String(x.id) === String(m.reply_to_id));
    if (!o) return '<div class="dm-q old" data-qid="' + escapeHtml(m.reply_to_id) + '"><span>رسالة سابقة</span></div>';
    const mine = currentUser && o.sender_id === currentUser.id;
    return '<div class="dm-q' + (mine ? ' mine' : '') + '" data-qid="' + escapeHtml(o.id) + '"><b>' + escapeHtml(dmReplyName(o)) + '</b><span>' + escapeHtml(dmSnippet(o)) + '</span></div>';
}

function dmReplyRender() {
    let bar = dmEl('dm-replybar');
    const comp = dmEl('dm-composer');
    if (!dmReply || !dmPeer || dmReply.peer !== dmPeer.id || !comp || !dmEl('dm-input')) {
        if (bar) bar.remove();
        if (dmReply && (!dmPeer || dmReply.peer !== dmPeer.id)) dmReply = null;
        return;
    }
    if (!bar) {
        bar = document.createElement('div');
        bar.id = 'dm-replybar';
        bar.className = 'dm-replybar';
        comp.parentNode.insertBefore(bar, comp);
    }
    bar.innerHTML = '<div class="rb-t"><b>' + escapeHtml(dmReply.name) + '</b><span>' + escapeHtml(dmReply.snippet) + '</span></div>' +
        '<button type="button" class="rb-x" aria-label="إلغاء الرد" onclick="dmReplyCancel()">' + DM_ICO.close + '</button>';
}

function dmReplyCancel() {
    dmReply = null;
    const bar = dmEl('dm-replybar');
    if (bar) bar.remove();
}

function dmReplyTo(mid) {
    if (!dmPeer || !dmEl('dm-input')) return;
    if (!dmReplyCols) { showToast('الرد لسه محتاج ملف الـ SQL', 'info'); return; }
    const o = (dmLastRaw || []).find(x => String(x.id) === String(mid));
    if (!o || o.deleted_for_everyone_at) return;
    dmReply = { id: o.id, peer: dmPeer.id, name: dmReplyName(o), snippet: dmSnippet(o) };
    dmReplyRender();
    const inp = dmEl('dm-input');
    if (inp) { try { inp.focus(); } catch (e) { /* خلاص */ } }
}

function dmReplyFromSel() {
    const k = Object.keys(dmSel)[0];
    if (dmSelCount() !== 1 || !k) return;
    dmSelReset();
    dmReplyTo(k);
}

// إدخال الرسالة (نص أو صوت) مع الرد لو موجود. لو العمود مش موجود بنبعت من غيره.
async function dmInsertMsg(payload) {
    const p = Object.assign({}, payload);
    if (dmReplyCols && dmReply && dmPeer && dmReply.peer === p.recipient_id) p.reply_to_id = dmReply.id;
    let res = await supabaseClient.from('dm_messages').insert(p);
    if (res.error && p.reply_to_id && String(res.error.message || '').indexOf('reply_to_id') !== -1) {
        dmReplyCols = false;
        delete p.reply_to_id;
        res = await supabaseClient.from('dm_messages').insert(p);
    }
    if (!res.error) dmReplyCancel();
    return res;
}

// السحب + الضغط على الاقتباس
function dmSwipeBind(box) {
    if (box.dataset.swBound) return;
    box.dataset.swBound = '1';
    const MAXD = 44, TRIG = 34;
    let b = null, sx = 0, sy = 0, dx = 0, active = false, dead = false, lastSwipe = 0, icon = null;
    // السحب جوه الشات ما يبدّلش التابات
    box.addEventListener('touchstart', ev => { if (ev.target.closest && ev.target.closest('.dm-b')) ev.stopPropagation(); }, { passive: true });
    const reset = animate => {
        if (b) {
            const el = b, ic = icon;
            el.style.transition = animate ? 'transform .18s ease-out' : 'none';
            el.style.transform = '';
            setTimeout(() => { el.style.transition = ''; if (ic && ic.parentNode) ic.remove(); }, 200);
        }
        b = null; icon = null; active = false; dx = 0;
    };
    box.addEventListener('pointerdown', ev => {
        reset(false);
        dead = false;
        if (ev.button > 0 || dmSelCount()) { dead = true; return; }
        const t = ev.target.closest('.dm-b[data-mid]');
        if (!t || ev.target.closest('.dm-rx-c') || ev.target.closest('.dm-q')) { dead = true; return; }
        b = t; sx = ev.clientX; sy = ev.clientY; dx = 0; active = false;
    });
    box.addEventListener('pointermove', ev => {
        if (!b || dead) return;
        const mx = ev.clientX - sx, my = ev.clientY - sy;
        if (!active) {
            if (Math.abs(my) > 12 && Math.abs(my) > Math.abs(mx)) { dead = true; b = null; return; }
            if (Math.abs(mx) > 12 && Math.abs(mx) > Math.abs(my) * 1.5) {
                active = true;
                icon = document.createElement('i');
                icon.className = 'dm-swipe-ic';
                icon.innerHTML = DM_REPLY_ICO;
                b.style.transition = 'none';
                b.style.transform = 'translateX(0.01px)';
                b.appendChild(icon);
            } else return;
        }
        // البابل بيتحرك ناحية اتجاه السحب، والسهم بيظهر في المساحة اللي اتفتحت
        dx = Math.max(-MAXD, Math.min(MAXD, mx));
        b.style.transform = 'translateX(' + dx + 'px)';
        if (icon) {
            icon.classList.toggle('l', dx > 0);
            icon.classList.toggle('r', dx < 0);
            icon.classList.toggle('go', Math.abs(dx) >= TRIG);
        }
    });
    const end = ev => {
        if (!b) return;
        const fire = active && Math.abs(dx) >= TRIG && ev.type === 'pointerup';
        const mid = b.dataset.mid;
        if (active) lastSwipe = Date.now();
        reset(true);
        if (fire) {
            try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* خلاص */ }
            dmReplyTo(mid);
        }
    };
    box.addEventListener('pointerup', end);
    box.addEventListener('pointercancel', end);
    // منع الضغطة اللي بعد السحب (مثلا زرار تشغيل الصوت)
    box.addEventListener('click', ev => {
        if (Date.now() - lastSwipe < 350) { ev.stopPropagation(); ev.preventDefault(); }
    }, true);
    // ضغطة على الاقتباس: روح للرسالة الأصلية
    box.addEventListener('click', ev => {
        const q = ev.target.closest('.dm-q[data-qid]');
        if (!q || dmSelCount()) return;
        const target = Array.prototype.find.call(box.querySelectorAll('.dm-b[data-mid]'), x => x.dataset.mid === q.dataset.qid);
        if (!target) { showToast('الرسالة الأصلية قديمة ومش ظاهرة', 'info'); return; }
        target.scrollIntoView({ block: 'center', behavior: 'smooth' });
        target.classList.remove('dm-flash');
        void target.offsetWidth;
        target.classList.add('dm-flash');
        setTimeout(() => target.classList.remove('dm-flash'), 1500);
    });
}

function dmEl(id) { return document.getElementById(id); }
function dmTs(iso) { return iso ? new Date(iso).getTime() : 0; }

function dmTime(iso) {
    const d = new Date(iso);
    let h = d.getHours();
    const m = String(d.getMinutes()).padStart(2, '0');
    const ap = h >= 12 ? 'م' : 'ص';
    h = h % 12 || 12;
    return h + ':' + m + ' ' + ap;
}

function dmDayLabel(iso) {
    const d = new Date(iso);
    const t = new Date();
    const same = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
    if (same(d, t)) return 'النهاردة';
    const y = new Date(t.getTime() - 86400000);
    if (same(d, y)) return 'أمس';
    return d.getDate() + '/' + (d.getMonth() + 1) + '/' + d.getFullYear();
}

function dmShort(iso) {
    const d = new Date(iso);
    const t = new Date();
    if (d.getFullYear() === t.getFullYear() && d.getMonth() === t.getMonth() && d.getDate() === t.getDate()) return dmTime(iso);
    return dmDayLabel(iso);
}

function dmChevron() {
    return '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';
}

function dmShowScreen() {
    const s = dmEl('dm-screen');
    if (s) {
        s.classList.remove('hidden');
        liftrBackPush('dm-screen', closeMessages);
    }
}

function closeMessages() {
    dmCancelRecording();
    dmStopPlayer();
    const s = dmEl('dm-screen');
    if (s) s.classList.add('hidden');
    stopDmChatPoll();
    dmView = null;
    dmPeer = null;
    const menu = dmEl('dm-menu');
    if (menu) menu.classList.add('hidden');
    dmDelCloseSheet();
    dmSelReset();
    liftrBackPop('dm-chat');
    liftrBackPop('dm-screen');
}

function toggleMessages() {
    const s = dmEl('dm-screen');
    if (s && !s.classList.contains('hidden')) { closeMessages(); return; }
    openMessages();
}

async function openMessages() {
    if (!currentUser) return;
    closeSettings();
    dmShowScreen();
    renderDmList();
}

function renderDmList() {
    dmCancelRecording();
    dmStopPlayer();
    dmView = 'list';
    dmSelReset();
    liftrBackPop('dm-chat');
    dmPeer = null;
    stopDmChatPoll();
    const body = dmEl('dm-body');
    if (!body) return;
    body.innerHTML = `
        <div class="dm-head"><h3>الرسائل</h3></div>
        <div class="dm-search"><input id="dm-search-input" type="text" placeholder="ابحث عن لاعب تبعتله رسالة..." oninput="dmSearchInput()" autocomplete="off"></div>
        <div id="dm-list" class="dm-scroll"><div class="search-note">بيحمّل...</div></div>`;
    loadDmList();
}

function dmRow(p, last, unread, meId, isBlocked) {
    const name = p.full_name || 'عضو';
    const mine = last && last.sender_id === meId;
    const lastTxt = last
        ? (last.deleted_for_everyone_at
            ? (mine ? '🚫 انت حذفت الرسالة دي' : '🚫 تم حذف هذه الرسالة')
            : (last.voice_path ? '🎤 رسالة صوتية' : escapeHtml(last.body)))
        : '';
    return `
        <button type="button" class="dm-row${unread ? ' unread' : ''}${isBlocked ? ' blocked' : ''}" onclick="openChat('${escapeHtml(p.id)}')">
            <div class="dm-av">${avatarInner(p.avatar_url, name)}</div>
            <div class="dm-t">
                <div class="dm-n"><span>${escapeHtml(name)}${vBadge(p)}</span>${last ? `<small>${escapeHtml(dmShort(last.created_at))}</small>` : ''}</div>
                <div class="dm-m"><span>${last ? (last.deleted_for_everyone_at ? '' : (mine ? 'انت: ' : '')) + lastTxt : escapeHtml(p.gym_name || '')}</span>${isBlocked ? '<i class="dm-blk">محظور</i>' : (unread ? `<i class="dm-badge">${unread > 9 ? '9+' : unread}</i>` : '')}</div>
            </div>
        </button>`;
}

function dmMsgCols() {
    return 'id,sender_id,recipient_id,body,created_at,voice_path,voice_secs' + (dmDelCols ? ',deleted_for_everyone_at' : '') + (dmReplyCols ? ',reply_to_id' : '');
}

function dmStoreHidden(rows) {
    dmHiddenIds = {};
    (rows || []).forEach(h => { dmHiddenIds[String(h.message_id)] = true; });
}

async function loadDmList() {
    const box = dmEl('dm-list');
    if (!box) return;
    const me = currentUser.id;
    try {
        const [msgRes, stRes, blkRes, hidRes] = await Promise.all([
            supabaseClient.from('dm_messages').select(dmMsgCols())
                .order('created_at', { ascending: false }).limit(300),
            supabaseClient.from('dm_state').select('other_id,read_at,hidden_at').eq('user_id', me),
            supabaseClient.from('dm_blocks').select('blocked_id').eq('blocker_id', me),
            supabaseClient.from('dm_hidden_messages').select('message_id').eq('user_id', me).limit(2000)
        ]);
        if (msgRes.error) {
            if (dmReplyCols && String(msgRes.error.message || '').indexOf('reply_to_id') !== -1) { dmReplyCols = false; return loadDmList(); }
            if (dmDelCols && String(msgRes.error.message || '').indexOf('deleted_for_everyone_at') !== -1) { dmDelCols = false; return loadDmList(); }
            throw msgRes.error;
        }
        if (!hidRes.error) dmStoreHidden(hidRes.data); // لو الجدول لسه ما اتعملش (الـ SQL ما اتشغلش) بنكمل من غيره
        if (dmView !== 'list') return;
        const st = {};
        (stRes.data || []).forEach(s => { st[s.other_id] = s; });
        const blocked = new Set((blkRes.data || []).map(b => b.blocked_id));
        const convos = {};
        const order = [];
        (msgRes.data || []).forEach(m => {
            if (dmHiddenIds[String(m.id)]) return; // متحذوفة "لدي"
            const other = m.sender_id === me ? m.recipient_id : m.sender_id;
            const s = st[other];
            if (s && s.hidden_at && dmTs(m.created_at) <= dmTs(s.hidden_at)) return;
            if (!convos[other]) { convos[other] = { last: m, unread: 0 }; order.push(other); }
            if (!blocked.has(other) && m.recipient_id === me && (!s || !s.read_at || dmTs(m.created_at) > dmTs(s.read_at))) convos[other].unread++;
        });
        if (order.length === 0) {
            box.innerHTML = '<div class="empty-state compact"><h3>مفيش رسايل لسه</h3><p>ادخل على بروفايل أي لاعب واضغط "رسالة"، أو دوّر على اسمه فوق.</p></div>';
            return;
        }
        const { data: profs } = await supabaseClient.from('profiles')
            .select('id,full_name,avatar_url,is_verified,gym_name').in('id', order);
        const pm = {};
        (profs || []).forEach(p => { pm[p.id] = p; });
        if (dmView !== 'list') return;
        box.innerHTML = order.map(id => dmRow(pm[id] || { id, full_name: 'عضو' }, convos[id].last, convos[id].unread, me, blocked.has(id))).join('');
        setDmDot(order.reduce((a, id) => a + (convos[id].unread || 0), 0));
    } catch (err) {
        console.error('DM List Error:', err);
        box.innerHTML = `<div class="search-note">مش قادر أفتح الرسايل: ${escapeHtml(err.message || '')}</div>`;
    }
}

function dmSearchInput() {
    if (dmSearchTimer) clearTimeout(dmSearchTimer);
    dmSearchTimer = setTimeout(dmRunSearch, 300);
}

async function dmRunSearch() {
    const inp = dmEl('dm-search-input');
    const box = dmEl('dm-list');
    if (!inp || !box || dmView !== 'list') return;
    const q = inp.value.replace(/[%_,()*]/g, ' ').trim();
    if (q.length < 2) { loadDmList(); return; }
    try {
        const { data, error } = await supabaseClient.from('profiles')
            .select('id,full_name,avatar_url,is_verified,gym_name')
            .ilike('full_name', '%' + q + '%').neq('id', currentUser.id).limit(10);
        if (error) throw error;
        if (dmEl('dm-search-input').value.replace(/[%_,()*]/g, ' ').trim() !== q) return;
        box.innerHTML = (data && data.length)
            ? data.map(p => dmRow(p, null, 0, currentUser.id)).join('')
            : '<div class="search-note">مفيش لاعب بالاسم ده</div>';
    } catch (err) {
        box.innerHTML = '<div class="search-note">مش قادر أدوّر دلوقتي</div>';
    }
}

async function openChat(userId) {
    if (!currentUser || !userId || userId === currentUser.id) return;
    if (typeof closeUserProfile === 'function') closeUserProfile();
    closeSettings();
    dmShowScreen();
    dmCancelRecording();
    dmStopPlayer();
    dmView = 'chat';
    liftrBackPush('dm-chat', renderDmList);
    dmRenderKey = '';
    dmRx = {};
    dmSelReset();
    dmRxClosePicker();
    dmLastRaw = [];
    dmHiddenAt = 0;
    dmReadAt = 0;
    stopDmChatPoll();
    const body = dmEl('dm-body');
    body.innerHTML = '<div class="search-note">بيحمّل...</div>';
    try {
        const [pRes, stRes, status, hidRes] = await Promise.all([
            supabaseClient.from('profiles').select('id,full_name,avatar_url,is_verified,gym_name').eq('id', userId).maybeSingle(),
            supabaseClient.from('dm_state').select('read_at,hidden_at').eq('user_id', currentUser.id).eq('other_id', userId).maybeSingle(),
            supabaseClient.rpc('dm_chat_status', { p_other: userId }),
            supabaseClient.from('dm_hidden_messages').select('message_id').eq('user_id', currentUser.id).limit(2000)
        ]);
        if (!hidRes.error) dmStoreHidden(hidRes.data);
        if (pRes.error) throw pRes.error;
        if (!pRes.data) throw new Error('اللاعب مش موجود');
        if (dmView !== 'chat') return;
        dmPeer = pRes.data;
        if (stRes.data) { dmHiddenAt = dmTs(stRes.data.hidden_at); dmReadAt = dmTs(stRes.data.read_at); }
        const name = dmPeer.full_name || 'عضو';
        body.innerHTML = `
            <div class="dm-head chat">
                <button type="button" class="dm-icon-btn" aria-label="رجوع" onclick="renderDmList()">${dmChevron()}</button>
                <button type="button" class="dm-who" onclick="openUserProfile('${escapeHtml(dmPeer.id)}')">
                    <span class="dm-av sm">${avatarInner(dmPeer.avatar_url, name)}</span>
                    <span class="dm-who-t"><b>${escapeHtml(name)}${vBadge(dmPeer)}</b><small>${escapeHtml(dmPeer.gym_name || '')}</small></span>
                </button>
                <button type="button" class="dm-icon-btn" aria-label="خيارات" onclick="toggleDmMenu()"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"><circle cx="12" cy="5" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="12" cy="19" r="1.2"/></svg></button>
                <div id="dm-menu" class="dm-menu hidden">
                    <button type="button" onclick="dmBlockPeer()">حظر ${escapeHtml(name)}</button>
                    <button type="button" class="r" onclick="openDmReport()">إبلاغ عن اللاعب</button>
                    <button type="button" class="r" onclick="dmDeleteConversation()">مسح المحادثة</button>
                </div>
            </div>
            <div id="dm-selbar" class="dm-head dm-selbar hidden">
                <button type="button" class="dm-icon-btn" aria-label="إلغاء التحديد" onclick="dmSelReset()">${DM_ICO.close}</button>
                <span id="dm-sel-n" class="dm-sel-n">0</span>
                <button type="button" id="dm-sel-reply" class="dm-icon-btn hidden" aria-label="رد" onclick="dmReplyFromSel()">${DM_REPLY_ICO}</button>
                <button type="button" class="dm-icon-btn dm-sel-del" aria-label="حذف" onclick="dmAskDelete()">${DM_ICO.trashBig}</button>
            </div>
            <div id="dm-msgs" class="dm-msgs"></div>
            <div id="dm-composer" class="dm-composer"></div>`;
        renderDmComposer(status.data);
        await refreshChat(true);
        startDmChatPoll();
    } catch (err) {
        console.error('Open Chat Error:', err);
        body.innerHTML = `<div class="dm-head chat"><button type="button" class="dm-icon-btn" onclick="renderDmList()">${dmChevron()}</button></div><div class="search-note">مش قادر أفتح المحادثة: ${escapeHtml(err.message || '')}</div>`;
    }
}

// ==========================================
// الرسائل الصوتية (اضغط مطوّلاً للتسجيل، سيب للإرسال، اسحب شمال للإلغاء، اسحب فوق للقفل)
// ==========================================
const DM_VOICE_MAX = 60;
const DM_ICO = {
    play: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>',
    pause: '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
    mic: '<svg class="ic-mic" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/></svg>',
    send: '<svg class="ic-send" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transform:scaleX(-1)"><path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg>',
    trash: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>',
    close: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 6l12 12M18 6L6 18"/></svg>',
    trashBig: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v6M14 11v6"/></svg>',
    lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>',
    up: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 15l6-6 6 6"/></svg>',
    chev: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>'
};
let dmRec = null;
let dmPlayer = null;

function dmCanRecord() {
    return !!(window.MediaRecorder && navigator.mediaDevices && navigator.mediaDevices.getUserMedia);
}
function dmFmtDur(s) {
    s = Math.max(0, Math.round(s));
    return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
function dmInputChanged() {
    const inp = dmEl('dm-input');
    const mic = dmEl('dm-mic');
    const send = dmEl('dm-send');
    if (!inp || !send) return;
    const has = inp.value.trim().length > 0;
    if (mic) { mic.classList.toggle('hidden', has); send.classList.toggle('hidden', !has); }
}

function dmRecUI(on, locked) {
    const c = dmEl('dm-composer');
    if (!c) return;
    c.classList.toggle('recording', !!on);
    c.classList.toggle('locked', !!on && !!locked);
    const bar = dmEl('dm-holdbar'); if (bar) bar.classList.toggle('hidden', !on);
    const lk = dmEl('dm-lockpill'); if (lk) lk.classList.toggle('hidden', !on || !!locked);
    const tr = dmEl('dm-rec-trash'); if (tr) tr.classList.toggle('hidden', !on || !locked);
    const hint = dmEl('dm-rec-hint');
    if (hint) hint.innerHTML = locked ? DM_ICO.lock + ' مقفول' : 'اسحب للإلغاء ' + DM_ICO.chev;
    const mic = dmEl('dm-mic');
    if (mic) { mic.style.transform = ''; if (!on) mic.classList.remove('hot'); }
    if (lk) lk.classList.remove('hot');
}

function dmMicDown(e) {
    const r = dmRec;
    if (r && r.locked) { e.preventDefault(); dmFinishRec(true); return; }
    if (r || dmBusy || !dmPeer) return;
    e.preventDefault();
    if (!dmCanRecord()) { showToast('المتصفح ده مش بيدعم التسجيل الصوتي', 'error'); return; }
    const mic = e.currentTarget;
    try { mic.setPointerCapture(e.pointerId); } catch (err) { /* مش مهم */ }
    dmRec = {
        peer: dmPeer.id, x0: e.clientX, y0: e.clientY, t0: Date.now(), recStart: 0,
        state: 'starting', released: false, locked: false, done: false,
        chunks: [], stream: null, rec: null, timer: null, mime: ''
    };
    dmStartRecording(dmRec);
}

async function dmStartRecording(r) {
    let permBefore = 'unknown';
    try { permBefore = (await navigator.permissions.query({ name: 'microphone' })).state; } catch (e) { /* مش كل المتصفحات */ }
    let stream;
    try {
        stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (err) {
        console.error('Mic Error:', err);
        if (dmRec === r) dmRec = null;
        const n = err && err.name;
        if (n === 'NotAllowedError' || n === 'SecurityError') showToast('المايك مقفول. فعّله للموقع ده من إعدادات المتصفح', 'error');
        else if (n === 'NotFoundError') showToast('مفيش مايك في الجهاز', 'error');
        else showToast('مش قادر أشغّل المايك', 'error');
        return;
    }
    if (dmRec !== r || r.done || r.released || !dmPeer || dmPeer.id !== r.peer) {
        stream.getTracks().forEach(t => t.stop());
        if (dmRec === r) dmRec = null;
        showToast(permBefore === 'prompt' ? 'اتفعل المايك، اضغط مطوّلاً تاني للتسجيل' : 'اضغط مطوّلاً للتسجيل', 'info');
        return;
    }
    try {
        const cands = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
        const mime = cands.find(m => MediaRecorder.isTypeSupported(m)) || '';
        const opts = { audioBitsPerSecond: 32000 };
        if (mime) opts.mimeType = mime;
        const rec = new MediaRecorder(stream, opts);
        r.stream = stream; r.rec = rec; r.mime = rec.mimeType || mime || 'audio/webm';
        rec.ondataavailable = ev => { if (ev.data && ev.data.size) r.chunks.push(ev.data); };
        rec.start(250);
        r.recStart = Date.now();
        r.state = 'rec';
        dmRecUI(true, false);
        const t = dmEl('dm-rec-t'); if (t) t.textContent = '0:00';
        try { if (navigator.vibrate) navigator.vibrate(12); } catch (e) { /* مش مهم */ }
        r.timer = setInterval(() => {
            const sec = (Date.now() - r.recStart) / 1000;
            const tt = dmEl('dm-rec-t'); if (tt) tt.textContent = dmFmtDur(sec);
            if (sec >= DM_VOICE_MAX) dmFinishRec(true);
        }, 200);
    } catch (err) {
        console.error('Recorder Error:', err);
        stream.getTracks().forEach(t => t.stop());
        if (dmRec === r) dmRec = null;
        dmRecUI(false);
        showToast('مش قادر أبدأ التسجيل على الجهاز ده', 'error');
    }
}

function dmMicMove(e) {
    const r = dmRec;
    if (!r || r.locked || r.done || r.state !== 'rec') return;
    const dx = e.clientX - r.x0;
    const dy = r.y0 - e.clientY;
    const mic = dmEl('dm-mic');
    if (mic) mic.style.transform = 'translate(' + Math.max(-120, Math.min(0, dx)) + 'px,' + (-Math.max(0, Math.min(90, dy))) + 'px) scale(1.2)';
    const lk = dmEl('dm-lockpill'); if (lk) lk.classList.toggle('hot', dy > 35);
    if (dx < -90) { dmFinishRec(false); showToast('اتلغى التسجيل', 'info'); return; }
    if (dy > 70) {
        r.locked = true;
        dmRecUI(true, true);
        try { if (navigator.vibrate) navigator.vibrate(20); } catch (err) { /* مش مهم */ }
    }
}

function dmMicUp() {
    const r = dmRec;
    if (!r || r.locked || r.done) return;
    if (r.state === 'starting') { r.released = true; return; }
    if (Date.now() - r.t0 < 1000) { dmFinishRec(false); showToast('اضغط مطوّلاً للتسجيل', 'info'); return; }
    dmFinishRec(true);
}

function dmMicCancel() {
    const r = dmRec;
    if (!r || r.locked || r.done) return;
    if (r.state === 'starting') { r.released = true; return; }
    dmFinishRec(false);
    showToast('اتلغى التسجيل', 'info');
}

async function dmFinishRec(send) {
    const r = dmRec;
    if (!r || r.done) return;
    r.done = true;
    if (r.timer) clearInterval(r.timer);
    const secs = r.recStart ? Math.round((Date.now() - r.recStart) / 1000) : 0;
    let stopped = Promise.resolve();
    if (r.rec && r.rec.state !== 'inactive') {
        stopped = new Promise(res => { r.rec.onstop = res; });
        try { r.rec.stop(); } catch (e) { /* خلاص */ }
    }
    if (r.stream) { try { r.stream.getTracks().forEach(t => t.stop()); } catch (e) { /* خلاص */ } }
    dmRecUI(false);
    await stopped;
    if (dmRec === r) dmRec = null;
    if (!send) return;
    if (secs < 1 || !r.chunks.length) { showToast('اضغط مطوّلاً للتسجيل', 'info'); return; }
    if (!dmPeer || dmPeer.id !== r.peer) return;
    const type = (r.mime || 'audio/webm').split(';')[0];
    await dmSendVoice(new Blob(r.chunks, { type }), Math.min(DM_VOICE_MAX, Math.max(1, secs)), r.peer);
}

function dmCancelRecording() {
    if (dmRec && !dmRec.done) {
        if (dmRec.state === 'starting') { dmRec.released = true; }
        else dmFinishRec(false);
    }
}

async function dmSendVoice(blob, secs, peerId) {
    if (dmBusy) return;
    dmBusy = true;
    const me = currentUser.id;
    const ext = blob.type.indexOf('mp4') !== -1 ? 'mp4' : (blob.type.indexOf('ogg') !== -1 ? 'ogg' : 'webm');
    const path = me + '/' + Date.now() + '-' + Math.random().toString(36).slice(2, 8) + '.' + ext;
    try {
        const up = await supabaseClient.storage.from('dm-voice').upload(path, blob, { contentType: blob.type, cacheControl: '3600', upsert: false });
        if (up.error) throw up.error;
        const { error } = await dmInsertMsg({ recipient_id: peerId, body: '', voice_path: path, voice_secs: secs });
        if (error) {
            try { await supabaseClient.storage.from('dm-voice').remove([path]); } catch (e) { /* خلاص */ }
            throw error;
        }
        dmBusy = false;
        await refreshChat(true);
    } catch (err) {
        console.error('Send Voice Error:', err);
        const m = String((err && err.message) || '');
        if (m.indexOf('rate_limit') !== -1) showToast('بتبعت بسرعة، استنى شوية', 'error');
        else if (m.toLowerCase().indexOf('bucket') !== -1 || m.indexOf('voice_path') !== -1) showToast('الرسايل الصوتية لسه ما اتفعلتش (محتاجة SQL)', 'error');
        else if ((err && (err.code === '42501' || err.statusCode === '403')) || m.toLowerCase().indexOf('row-level security') !== -1 || m.toLowerCase().indexOf('unauthorized') !== -1) {
            showToast('مش متاح تبعت رسايل للاعب ده دلوقتي', 'error');
            try {
                const st = await supabaseClient.rpc('dm_chat_status', { p_other: peerId });
                renderDmComposer(st.data);
            } catch (e) { /* تجاهل */ }
        } else showToast('الرسالة الصوتية ما اتبعتتش، جرب تاني', 'error');
    } finally {
        dmBusy = false;
    }
}

function dmVoiceBubble(m, me) {
    const secs = Number(m.voice_secs) || 0;
    return `<div class="dm-b voice ${m.sender_id === me ? 'me' : 'th'}" data-vid="${escapeHtml(m.id)}" data-mid="${escapeHtml(m.id)}" data-secs="${secs}" data-path="${escapeHtml(m.voice_path)}">
        ${dmQuoteHtml(m)}<div class="vr"><button type="button" class="vp" aria-label="تشغيل" onclick="dmPlayVoiceBtn(this)">${DM_ICO.play}</button><div class="vt"><i></i></div><span class="vd">${dmFmtDur(secs)}</span></div>
        <small>${escapeHtml(dmTime(m.created_at))}</small>${dmRxChips(m.id)}</div>`;
}

// مسار الصوت بنقراه من data-path بدل ما نحشره جوه onclick
// (كده مفيش طريقة حد يبعت "مسار" فيه كود يتنفذ عند اللي يستقبله)
function dmPlayVoiceBtn(btn) {
    const box = btn && btn.closest ? btn.closest('.dm-b') : null;
    if (!box) return;
    dmPlayVoice(box.dataset.vid, box.dataset.path, Number(box.dataset.secs) || 0);
}

function dmSyncPlayerUI() {
    document.querySelectorAll('.dm-b.voice').forEach(el => {
        const secs = Number(el.dataset.secs) || 0;
        const fill = el.querySelector('.vt i');
        const btn = el.querySelector('.vp');
        const d = el.querySelector('.vd');
        const on = dmPlayer && el.dataset.vid === dmPlayer.id;
        if (on) {
            const cur = dmPlayer.audio.currentTime || 0;
            if (fill) fill.style.width = (secs ? Math.min(100, cur / secs * 100) : 0) + '%';
            if (btn) btn.innerHTML = dmPlayer.audio.paused ? DM_ICO.play : DM_ICO.pause;
            if (d) d.textContent = dmFmtDur(cur);
        } else {
            if (fill) fill.style.width = '0';
            if (btn) btn.innerHTML = DM_ICO.play;
            if (d) d.textContent = dmFmtDur(secs);
        }
    });
}

function dmStopPlayer() {
    if (dmPlayer) {
        const a = dmPlayer.audio;
        dmPlayer = null;
        try { a.pause(); a.removeAttribute('src'); a.load(); } catch (e) { /* خلاص */ }
    }
    dmSyncPlayerUI();
}

async function dmPlayVoice(id, path, secs) {
    if (dmPlayer && dmPlayer.id === id) {
        if (dmPlayer.audio.paused) { try { await dmPlayer.audio.play(); } catch (e) { /* خلاص */ } }
        else dmPlayer.audio.pause();
        dmSyncPlayerUI();
        return;
    }
    dmStopPlayer();
    try {
        const { data, error } = await supabaseClient.storage.from('dm-voice').createSignedUrl(path, 3600);
        if (error || !data || !data.signedUrl) throw (error || new Error('no url'));
        const a = new Audio(data.signedUrl);
        a.preload = 'auto';
        dmPlayer = { id, audio: a };
        a.ontimeupdate = dmSyncPlayerUI;
        a.onplay = dmSyncPlayerUI;
        a.onpause = dmSyncPlayerUI;
        a.onended = dmStopPlayer;
        a.onerror = () => { showToast('مش قادر أشغّل الرسالة الصوتية', 'error'); dmStopPlayer(); };
        dmSyncPlayerUI();
        await a.play();
    } catch (err) {
        console.error('Play Voice Error:', err);
        showToast('مش قادر أشغّل الرسالة الصوتية', 'error');
        dmStopPlayer();
    }
}

document.addEventListener('visibilitychange', () => {
    if (document.hidden && dmRec && !dmRec.done) { dmCancelRecording(); showToast('اتلغى التسجيل لأنك خرجت من التطبيق', 'info'); }
});

function renderDmComposer(status) {
    const c = dmEl('dm-composer');
    if (!c) return;
    if (status === 'ok') {
        const canRec = dmCanRecord();
        c.innerHTML = `
            ${canRec ? `<button type="button" id="dm-mic" class="dm-mic" aria-label="تسجيل صوتي" onpointerdown="dmMicDown(event)" onpointermove="dmMicMove(event)" onpointerup="dmMicUp(event)" onpointercancel="dmMicCancel(event)" oncontextmenu="return false">${DM_ICO.mic}${DM_ICO.send}</button>
            <div id="dm-holdbar" class="dm-holdbar hidden" oncontextmenu="return false"><i class="rd"></i><span class="rt" id="dm-rec-t">0:00</span><span class="hint" id="dm-rec-hint"></span><button type="button" id="dm-rec-trash" class="rc hidden" aria-label="إلغاء" onclick="dmFinishRec(false)">${DM_ICO.trash}</button></div>
            <div id="dm-lockpill" class="dm-lock hidden">${DM_ICO.lock}${DM_ICO.up}</div>` : ''}
            <input id="dm-input" type="text" maxlength="1000" placeholder="اكتب رسالة..." autocomplete="off" oninput="dmInputChanged()" onkeydown="if(event.key==='Enter'){event.preventDefault();sendDm();}">
            <button type="button" id="dm-send" class="dm-send${canRec ? ' hidden' : ''}" aria-label="إرسال" onclick="sendDm()"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="transform:scaleX(-1)"><path d="M22 2 11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg></button>`;
    } else if (status === 'blocked_by_me') {
        c.innerHTML = '<div class="dm-block-bar"><div class="dm-note">انت حاظر اللاعب ده.</div><button type="button" class="btn-unblock" onclick="dmUnblockPeer()">إلغاء الحظر</button></div>';
    } else {
        c.innerHTML = '<div class="dm-note">مش متاح تبعت رسايل للاعب ده دلوقتي.</div>';
    }
}

function toggleDmMenu() {
    const m = dmEl('dm-menu');
    if (m) m.classList.toggle('hidden');
}

function startDmChatPoll() {
    stopDmChatPoll();
    dmChatTimer = setInterval(() => { if (dmView === 'chat') refreshChat(false); }, 5000);
}

function stopDmChatPoll() {
    if (dmChatTimer) clearInterval(dmChatTimer);
    dmChatTimer = null;
}

async function refreshChat(first) {
    if (!dmPeer || dmView !== 'chat' || dmBusy) return;
    const me = currentUser.id;
    const peer = dmPeer.id;
    try {
        const { data, error } = await supabaseClient.from('dm_messages')
            .select(dmMsgCols())
            .or(`and(sender_id.eq.${me},recipient_id.eq.${peer}),and(sender_id.eq.${peer},recipient_id.eq.${me})`)
            .order('created_at', { ascending: false }).limit(200);
        if (error) {
            if (dmReplyCols && String(error.message || '').indexOf('reply_to_id') !== -1) { dmReplyCols = false; return refreshChat(first); }
            if (dmDelCols && String(error.message || '').indexOf('deleted_for_everyone_at') !== -1) { dmDelCols = false; return refreshChat(first); }
            throw error;
        }
        if (!dmPeer || dmPeer.id !== peer || dmView !== 'chat') return;
        dmLastRaw = data || [];
        const msgs = dmLastRaw.filter(m => dmTs(m.created_at) > dmHiddenAt && !dmHiddenIds[String(m.id)]).reverse();
        await dmLoadReactions(msgs);
        if (!dmPeer || dmPeer.id !== peer || dmView !== 'chat') return;
        const delSig = msgs.map(m => (m.deleted_for_everyone_at ? '1' : '0')).join('');
        const key = msgs.length + ':' + (msgs.length ? msgs[msgs.length - 1].id : '') + ':' + dmRxSig + ':' + delSig + ':' + Object.keys(dmHiddenIds).length;
        const box = dmEl('dm-msgs');
        if (box && key !== dmRenderKey) {
            const nearBottom = first || (box.scrollHeight - box.scrollTop - box.clientHeight < 90);
            dmRenderKey = key;
            let html = '';
            let lastDay = '';
            if (msgs.length === 0) html = '<div class="dm-empty">ابدأ المحادثة، اكتب أول رسالة.</div>';
            msgs.forEach(m => {
                const day = dmDayLabel(m.created_at);
                if (day !== lastDay) { html += `<div class="dm-day">${escapeHtml(day)}</div>`; lastDay = day; }
                if (m.deleted_for_everyone_at) {
                    const mineDel = m.sender_id === me;
                    html += `<div class="dm-b del ${mineDel ? 'me' : 'th'}"><span class="dm-del-t">${mineDel ? '🚫 انت حذفت الرسالة دي' : '🚫 تم حذف هذه الرسالة'}</span><small>${escapeHtml(dmTime(m.created_at))}</small></div>`;
                    return;
                }
                html += m.voice_path ? dmVoiceBubble(m, me)
                    : `<div class="dm-b ${m.sender_id === me ? 'me' : 'th'}" data-mid="${escapeHtml(m.id)}">${dmQuoteHtml(m)}${escapeHtml(m.body)}<small>${escapeHtml(dmTime(m.created_at))}</small>${dmRxChips(m.id)}</div>`;
            });
            box.innerHTML = html;
            dmRxBind(box);
            dmSwipeBind(box);
            dmSyncPlayerUI();
            if (nearBottom) box.scrollTop = box.scrollHeight;
        }
        dmSelApply(msgs);
        dmReplyRender();
        const latestIn = msgs.filter(m => m.recipient_id === me).reduce((a, m) => Math.max(a, dmTs(m.created_at)), 0);
        if (latestIn > dmReadAt) {
            const { error: e2 } = await supabaseClient.from('dm_state').upsert(
                { user_id: me, other_id: peer, read_at: new Date(latestIn).toISOString() },
                { onConflict: 'user_id,other_id' });
            if (!e2) { dmReadAt = latestIn; refreshDmBadge(); }
        }
    } catch (err) {
        console.error('Chat Refresh Error:', err);
    }
}

async function sendDm() {
    if (!dmPeer || dmBusy) return;
    const inp = dmEl('dm-input');
    const btn = dmEl('dm-send');
    if (!inp) return;
    const text = inp.value.trim();
    if (!text) return;
    if (text.length > 1000) { showToast('الرسالة أطول من 1000 حرف', 'error'); return; }
    dmBusy = true;
    if (btn) btn.disabled = true;
    try {
        const { error } = await dmInsertMsg({ recipient_id: dmPeer.id, body: text });
        if (error) throw error;
        inp.value = '';
        dmInputChanged();
        dmBusy = false;
        await refreshChat(true);
    } catch (err) {
        console.error('Send DM Error:', err);
        const m = String((err && err.message) || '');
        if (m.indexOf('rate_limit') !== -1) showToast('بتبعت بسرعة، استنى شوية', 'error');
        else if ((err && err.code === '42501') || m.toLowerCase().indexOf('row-level security') !== -1) {
            showToast('مش متاح تبعت رسايل للاعب ده دلوقتي', 'error');
            try {
                const st = await supabaseClient.rpc('dm_chat_status', { p_other: dmPeer.id });
                renderDmComposer(st.data);
            } catch (e) { /* تجاهل */ }
        } else showToast('الرسالة ما اتبعتتش، جرب تاني', 'error');
    } finally {
        dmBusy = false;
        const b2 = dmEl('dm-send');
        if (b2) b2.disabled = false;
    }
}

async function dmBlockPeer() {
    if (!dmPeer) return;
    toggleDmMenu();
    if (!confirm('تحظر ' + (dmPeer.full_name || 'اللاعب') + '؟ مش هيقدر يبعتلك رسايل، وتقدر تلغي الحظر من الإعدادات.')) return;
    try {
        const { error } = await supabaseClient.from('dm_blocks').upsert(
            { blocked_id: dmPeer.id }, { onConflict: 'blocker_id,blocked_id' });
        if (error) throw error;
        showToast('تم الحظر', 'info');
        renderDmList();
    } catch (err) {
        console.error('Block Error:', err);
        showToast('مش قادر أحظر دلوقتي', 'error');
    }
}

async function dmUnblockPeer() {
    if (!dmPeer) return;
    try {
        const { error } = await supabaseClient.from('dm_blocks').delete()
            .eq('blocker_id', currentUser.id).eq('blocked_id', dmPeer.id);
        if (error) throw error;
        showToast('تم إلغاء الحظر', 'info');
        const st = await supabaseClient.rpc('dm_chat_status', { p_other: dmPeer.id });
        renderDmComposer(st.data);
    } catch (err) {
        showToast('مش قادر ألغي الحظر دلوقتي', 'error');
    }
}

async function dmDeleteConversation() {
    if (!dmPeer) return;
    toggleDmMenu();
    if (!confirm('تمسح المحادثة دي من عندك؟ اللاعب التاني هتفضل عنده.')) return;
    try {
        const latest = dmLastRaw.reduce((a, m) => Math.max(a, dmTs(m.created_at)), 0);
        if (!latest) { renderDmList(); return; }
        const iso = new Date(latest).toISOString();
        const { error } = await supabaseClient.from('dm_state').upsert(
            { user_id: currentUser.id, other_id: dmPeer.id, hidden_at: iso, read_at: iso },
            { onConflict: 'user_id,other_id' });
        if (error) throw error;
        showToast('اتمسحت المحادثة', 'info');
        refreshDmBadge();
        renderDmList();
    } catch (err) {
        console.error('Delete Conv Error:', err);
        showToast('مش قادر أمسح المحادثة', 'error');
    }
}

function openDmReport() {
    if (!dmPeer) return;
    toggleDmMenu();
    dmEl('dm-report-text').value = '';
    dmEl('dm-report-count').innerText = '0 / 300';
    dmEl('dm-report-modal').classList.remove('hidden');
    liftrBackPush('dm-report', closeDmReport);
}

function closeDmReport() {
    dmEl('dm-report-modal').classList.add('hidden');
    liftrBackPop('dm-report');
}

async function submitDmReport() {
    if (!dmPeer) return;
    const reason = dmEl('dm-report-text').value.trim().slice(0, 300);
    const me = currentUser.id;
    const myName = (userProfile && userProfile.full_name) || 'أنا';
    const pName = dmPeer.full_name || 'اللاعب';
    const ctx = dmLastRaw.slice(0, 6).reverse()
        .map(m => (m.sender_id === me ? myName : pName) + ': ' + (m.voice_path ? '[رسالة صوتية]' : m.body)).join('\n').slice(0, 1900);
    const btn = dmEl('dm-report-send');
    btn.disabled = true;
    try {
        const { error } = await supabaseClient.from('dm_reports').insert({ reported_id: dmPeer.id, reason: reason, context: ctx });
        if (error) throw error;
        closeDmReport();
        showToast('وصل البلاغ للإدارة، شكرًا ليك', 'success');
    } catch (err) {
        console.error('Report Error:', err);
        const m = String((err && err.message) || '');
        showToast(m.indexOf('rate_limit') !== -1 ? 'استنى دقيقة قبل بلاغ تاني' : 'مش قادر أبعت البلاغ، جرب تاني', 'error');
    } finally {
        btn.disabled = false;
    }
}

// ---------- النقطة الحمرا ----------
// ---------- صوت التنبيه (جوه التطبيق بس، متولّد بالكود) ----------
let audioCtx = null;
const badgePrev = {};
function soundOn() { return localStorage.getItem('liftr_sound') !== 'off'; }
function unlockAudio() {
    try {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return;
        if (!audioCtx) audioCtx = new AC();
        if (audioCtx.state === 'suspended') audioCtx.resume();
    } catch (e) { /* مفيش صوت */ }
}
['pointerdown', 'touchstart', 'keydown'].forEach(ev => document.addEventListener(ev, unlockAudio, { passive: true }));
function playTick(kind) {
    try {
        if (!soundOn() || !audioCtx || audioCtx.state !== 'running') return;
        const f = kind === 'dm' ? [880, 1175] : [660, 880];
        const t0 = audioCtx.currentTime;
        f.forEach((hz, i) => {
            const o = audioCtx.createOscillator();
            const g = audioCtx.createGain();
            o.type = 'sine';
            o.frequency.value = hz;
            const st = t0 + i * 0.09;
            g.gain.setValueAtTime(0.0001, st);
            g.gain.exponentialRampToValueAtTime(0.14, st + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0001, st + 0.16);
            o.connect(g); g.connect(audioCtx.destination);
            o.start(st); o.stop(st + 0.18);
        });
    } catch (e) { /* مفيش صوت */ }
}
function setSound(v) {
    localStorage.setItem('liftr_sound', v);
    if (v === 'on') { unlockAudio(); setTimeout(() => playTick('dm'), 60); }
    openSettings();
}

function setCountBadge(id, n, notify) {
    const d = document.getElementById(id);
    if (!d) return;
    n = Number(n) || 0;
    if (notify) {
        const prev = badgePrev[id];
        if (prev !== undefined && n > prev) playTick(id === 'dm-dot' ? 'dm' : 'bell');
        badgePrev[id] = n;
    }
    d.textContent = n > 9 ? '9+' : (n > 0 ? String(n) : '');
    d.classList.add('has-count');
    d.classList.toggle('hidden', n <= 0);
}

function setDmDot(n, notify) {
    setCountBadge('dm-dot', n === true ? 1 : n, notify);
}

async function refreshDmBadge() {
    if (!currentUser) return;
    try {
        const me = currentUser.id;
        const [mRes, sRes, bRes] = await Promise.all([
            supabaseClient.from('dm_messages').select('sender_id,created_at').eq('recipient_id', me)
                .order('created_at', { ascending: false }).limit(60),
            supabaseClient.from('dm_state').select('other_id,read_at,hidden_at').eq('user_id', me),
            supabaseClient.from('dm_blocks').select('blocked_id').eq('blocker_id', me)
        ]);
        if (mRes.error) throw mRes.error;
        const st = {};
        (sRes.data || []).forEach(s => { st[s.other_id] = s; });
        const bset = new Set(((bRes && bRes.data) || []).map(b => b.blocked_id));
        const unread = (mRes.data || []).filter(m => {
            if (bset.has(m.sender_id)) return false;
            const s = st[m.sender_id];
            const cut = s ? Math.max(dmTs(s.read_at), dmTs(s.hidden_at)) : 0;
            return dmTs(m.created_at) > cut;
        }).length;
        setDmDot(unread, true);
    } catch (err) {
        // الجداول لسه متعملتش: نوقف الفحص بدل ما نكرره
        stopDmBadge();
    }
}

function startDmBadge() {
    stopDmBadge();
    refreshDmBadge();
    dmBadgeTimer = setInterval(refreshDmBadge, 20000);
}

function stopDmBadge() {
    delete badgePrev['dm-dot'];
    if (dmBadgeTimer) clearInterval(dmBadgeTimer);
    dmBadgeTimer = null;
}

// ---------- الإعدادات ----------
function closeSettings() {
    const s = dmEl('settings-screen');
    if (s) s.classList.add('hidden');
    liftrBackPop('settings-blocked');
    liftrBackPop('settings');
}

function settingsHead(title, backFn) {
    return `<div class="dm-head chat"><button type="button" class="dm-icon-btn" aria-label="رجوع" onclick="${backFn}">${dmChevron()}</button><h3>${title}</h3></div>`;
}

async function openSettings() {
    if (!currentUser) return;
    closeMessages();
    const s = dmEl('settings-screen');
    if (!s) return;
    s.classList.remove('hidden');
    liftrBackPush('settings', closeSettings);
    let policy = 'everyone';
    let pol = null;
    try {
        pol = await supabaseClient.from('profiles').select('dm_policy').eq('id', currentUser.id).maybeSingle();
        if (pol.data && pol.data.dm_policy) policy = pol.data.dm_policy;
    } catch (e) { /* العمود لسه متضافش */ }
    const chevL = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>';
    const opt = (v, t) => `<button type="button" class="${policy === v ? 'on' : ''}" onclick="setDmPolicy('${v}')">${t}</button>`;
    s.querySelector('.set-body').innerHTML = `
        ${settingsHead('الإعدادات', 'closeSettings()')}
        <div class="set-sec">الخصوصية والرسائل</div>
        <div class="set-row col">
            <div class="set-line"><span class="set-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2L11 13"/><path d="M22 2l-7 20-4-9-9-4z"/></svg></span><div class="set-t"><b>مين يقدر يبعتلي رسالة</b><small>اختار مين يقدر يبدأ معاك محادثة</small></div></div>
            <div class="set-seg">${opt('everyone', 'الكل')}${opt('following', 'اللي بتابعهم')}${opt('nobody', 'محدش')}</div>
        </div>
        <button type="button" class="set-row" onclick="openBlockedList()"><span class="set-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/></svg></span><div class="set-t"><b>اللاعبين المحظورين</b></div>${chevL}</button>
        <div class="set-sec">الصوت</div>
        <div class="set-row col">
            <div class="set-line"><span class="set-t"><b>صوت الإشعارات والرسائل</b><small>نغمة خفيفة لما يوصلك جديد والتطبيق مفتوح</small></span></div>
            <div class="set-seg"><button type="button" class="${soundOn() ? 'on' : ''}" onclick="setSound('on')">شغّال</button><button type="button" class="${soundOn() ? '' : 'on'}" onclick="setSound('off')">مقفول</button></div>
        </div>
        <div class="set-sec">الدعم</div>
        <button type="button" class="set-row" onclick="openFeedback()"><span class="set-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/><line x1="12" y1="7.5" x2="12" y2="11"/><circle cx="12" cy="13.6" r=".6" fill="currentColor"/></svg></span><div class="set-t"><b>شكوى أو اقتراح</b><small>بتوصل للإدارة مباشرة</small></div>${chevL}</button>
        <div class="set-sec">عن التطبيق</div>
        <div class="set-credit">معلومات العضلات بصياغتنا من مصادر مفتوحة: OpenStax Anatomy &amp; Physiology 2e (CC BY)، وويكيبيديا (CC BY-SA)، وGray’s Anatomy 1918 (ملكية عامة)، والمصادر مكتوبة تحت كل كارت.<br>صور الجسم: Z-Anatomy / BodyParts3D (c) The Database Center for Life Science، رخصة CC BY-SA 4.0. تم التعديل بواسطة LIFTR (إزالة الراس والعظم، تلوين، وتحويل لصور). <a href="https://creativecommons.org/licenses/by-sa/4.0/" target="_blank" rel="noopener">الرخصة</a></div>
        <div class="set-sec">الحساب</div>
        <button type="button" class="set-row red" onclick="handleLogout()"><span class="set-ic"><svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#FF1744" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg></span><div class="set-t"><b>تسجيل الخروج</b></div></button>`;
}

async function setDmPolicy(v) {
    try {
        const { data, error } = await supabaseClient.from('profiles').update({ dm_policy: v })
            .eq('id', currentUser.id).select('id');
        if (error) throw error;
        if (!data || data.length === 0) throw new Error('الداتابيز رفضت التغيير');
        showToast('اتحفظ الإعداد ✓', 'success');
        openSettings();
    } catch (err) {
        console.error('Policy Error:', err);
        showToast('مش قادر أحفظ الإعداد: ' + (err.message || ''), 'error');
    }
}

async function openBlockedList() {
    liftrBackPush('settings-blocked', openSettings);
    const s = dmEl('settings-screen');
    const body = s.querySelector('.set-body');
    body.innerHTML = settingsHead('اللاعبين المحظورين', 'openSettings()') + '<div class="search-note">بيحمّل...</div>';
    try {
        const { data, error } = await supabaseClient.from('dm_blocks').select('blocked_id,created_at')
            .eq('blocker_id', currentUser.id).order('created_at', { ascending: false });
        if (error) throw error;
        const head = settingsHead('اللاعبين المحظورين', 'openSettings()');
        if (!data || data.length === 0) {
            body.innerHTML = head + '<div class="empty-state compact"><h3>مفيش لاعبين محظورين</h3></div>';
            return;
        }
        const ids = data.map(b => b.blocked_id);
        const { data: profs } = await supabaseClient.from('profiles').select('id,full_name,avatar_url,is_verified').in('id', ids);
        const pm = {};
        (profs || []).forEach(p => { pm[p.id] = p; });
        body.innerHTML = head + ids.map(id => {
            const p = pm[id] || { id, full_name: 'عضو' };
            return `<div class="dm-row"><div class="dm-av">${avatarInner(p.avatar_url, p.full_name)}</div><div class="dm-t"><div class="dm-n"><span>${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</span></div></div><button type="button" class="dm-unblock" onclick="unblockUser('${escapeHtml(id)}')">إلغاء الحظر</button></div>`;
        }).join('');
    } catch (err) {
        body.innerHTML = settingsHead('اللاعبين المحظورين', 'openSettings()') + '<div class="search-note">مش قادر أجيب القائمة</div>';
    }
}

async function unblockUser(id) {
    try {
        const { error } = await supabaseClient.from('dm_blocks').delete()
            .eq('blocker_id', currentUser.id).eq('blocked_id', id);
        if (error) throw error;
        showToast('تم إلغاء الحظر', 'info');
        openBlockedList();
    } catch (err) {
        showToast('مش قادر ألغي الحظر', 'error');
    }
}

async function unblockFromProfile(id) {
    try {
        const { error } = await supabaseClient.from('dm_blocks').delete()
            .eq('blocker_id', currentUser.id).eq('blocked_id', id);
        if (error) throw error;
        showToast('تم إلغاء الحظر', 'info');
        renderMsgButton(id);
    } catch (err) {
        showToast('مش قادر ألغي الحظر', 'error');
    }
}

// زرار "رسالة" في بروفايل لاعب تاني
async function renderMsgButton(userId) {
    const area = dmEl('msg-btn-area');
    if (!area) return;
    try {
        const { data, error } = await supabaseClient.rpc('dm_chat_status', { p_other: userId });
        if (error || !data) return;
        if (viewedUserId !== userId) return;
        if (data === 'blocked_by_me') {
            area.innerHTML = `<div class="dm-block-bar"><div class="dm-note">انت حاظر اللاعب ده.</div><button type="button" class="btn-unblock" onclick="unblockFromProfile('${escapeHtml(userId)}')">إلغاء الحظر</button></div>`;
            return;
        }
        area.innerHTML = (data === 'ok')
            ? `<button type="button" class="btn-edit-profile dm-msg-btn" onclick="openChat('${escapeHtml(userId)}')">رسالة</button>`
            : '<p class="dm-note-sm">الرسايل مش متاحة مع اللاعب ده.</p>';
    } catch (e) { /* الجداول لسه متعملتش */ }
}

// ---------- بلاغات الشات للأدمن ----------
async function loadAdminReports() {
    const box = dmEl('admin-reports');
    if (!box || !userProfile || userProfile.role !== 'admin') return;
    box.innerHTML = '<p class="admin-note">بجيب البلاغات...</p>';
    try {
        const { data, error } = await supabaseClient.from('dm_reports')
            .select('id,reporter_id,reported_id,reason,context,status,created_at')
            .order('created_at', { ascending: false }).limit(50);
        if (error) throw error;
        if (!data || data.length === 0) { box.innerHTML = '<p class="admin-note">مفيش بلاغات</p>'; return; }
        const ids = [...new Set(data.flatMap(r => [r.reporter_id, r.reported_id]))];
        const names = {};
        try {
            const { data: ps } = await supabaseClient.from('profiles').select('id,full_name').in('id', ids);
            (ps || []).forEach(p => { names[p.id] = p.full_name; });
        } catch (e) { /* الاسم اختياري */ }
        box.innerHTML = data.map(r => {
            const done = r.status === 'done';
            return `
                <div class="post-card admin-card fb-item${done ? ' done' : ''}">
                    <div class="fb-meta"><span><span class="fb-kind">بلاغ</span> • ${escapeHtml(names[r.reporter_id] || 'عضو')} ← ${escapeHtml(names[r.reported_id] || 'عضو')}</span><span>${escapeHtml(timeAgo(r.created_at))}</span></div>
                    ${r.reason ? `<p class="fb-msg">${escapeHtml(r.reason)}</p>` : ''}
                    ${r.context ? `<p class="fb-msg dm-ctx">${escapeHtml(r.context)}</p>` : ''}
                    ${done ? '' : `<button class="btn-primary-block" onclick="markReportDone('${escapeHtml(r.id)}')">تمت المراجعة</button>`}
                </div>`;
        }).join('');
    } catch (err) {
        console.error('Admin Reports Error:', err);
        box.innerHTML = `<p class="admin-note">مش قادر أجيب البلاغات: ${escapeHtml(err.message || '')}</p>`;
    }
}

async function markReportDone(id) {
    if (!userProfile || userProfile.role !== 'admin') return;
    try {
        const { error } = await supabaseClient.from('dm_reports').update({ status: 'done' }).eq('id', id);
        if (error) throw error;
        loadAdminReports();
        refreshAdminBadge();
    } catch (err) {
        showToast('مش قادر أحفظ: ' + err.message, 'error');
    }
}

// ==========================================
// التنقل بالسحب (Swipe) بين تابات الشريط السفلي
// ==========================================
(function initSwipeTabs() {
    const order = [
        ['nav-rank', 'tab-leaderboard'],
        ['nav-feed', 'tab-feed'],
        ['nav-challenges', 'tab-challenges'],
        ['nav-profile', 'tab-profile']
    ];
    const MIN_DIST = 70;      // أقل مسافة أفقية بالبكسل
    const MAX_ANGLE_RATIO = 0.6; // الحركة الرأسية لازم تبقى أقل من 60% من الأفقية
    let sx = 0, sy = 0, st = 0, tracking = false;

    function currentIndex() {
        for (let i = 0; i < order.length; i++) {
            const el = document.getElementById(order[i][1]);
            if (el && !el.classList.contains('hidden')) return i;
        }
        return -1;
    }

    function inHorizontalScroller(node) {
        while (node && node !== document.body && node.nodeType === 1) {
            if (node.scrollWidth > node.clientWidth + 2) {
                const ox = getComputedStyle(node).overflowX;
                if (ox === 'auto' || ox === 'scroll') return true;
            }
            node = node.parentElement;
        }
        return false;
    }

    function blocked(target) {
        if (!target || !target.closest) return true;
        if (target.closest('input, textarea, select, video, audio, canvas, button.nav-fab-btn, .app-navbar, [contenteditable="true"]')) return true;
        if (document.querySelector('.modal-overlay:not(.hidden)')) return true;
        if (inHorizontalScroller(target)) return true;
        return false;
    }

    document.addEventListener('touchstart', function (e) {
        tracking = false;
        if (e.touches.length !== 1) return;
        if (currentIndex() === -1) return;
        if (blocked(e.target)) return;
        sx = e.touches[0].clientX;
        sy = e.touches[0].clientY;
        st = Date.now();
        tracking = true;
    }, { passive: true });

    document.addEventListener('touchend', function (e) {
        if (!tracking) return;
        tracking = false;
        const t = e.changedTouches[0];
        const dx = t.clientX - sx;
        const dy = t.clientY - sy;
        if (Math.abs(dx) < MIN_DIST) return;
        if (Math.abs(dy) > Math.abs(dx) * MAX_ANGLE_RATIO) return;
        if (Date.now() - st > 800) return;
        const i = currentIndex();
        if (i === -1) return;
        // سحب يمين = التاب اللي بعده، سحب شمال = اللي قبله
        const next = dx > 0 ? i + 1 : i - 1;
        if (next < 0 || next >= order.length) return;
        switchTab(order[next][0], order[next][1]);
        window.scrollTo(0, 0);
    }, { passive: true });

    document.addEventListener('touchcancel', function () { tracking = false; }, { passive: true });
})();


// ==========================================
// زرار الرجوع بتاع التليفون (History API):
// أي نافذة/شات/شاشة بتتفتح بنسجّلها كخطوة في سجل المتصفح،
// فزرار الرجوع يقفل اللي فوق بس، وما يطلّعكش برة التطبيق
// إلا لما ميبقاش فيه حاجة مفتوحة.
// ==========================================
const liftrBackStack = [];      // النوافذ المفتوحة بالترتيب (آخر عنصر هو اللي فوق)
let liftrBackSentinel = false;  // هل فيه خطوة بتاعتنا لسه موجودة في السجل
let liftrBackIgnorePop = false; // popstate جاي من history.back() بتاعنا، نتجاهله
let liftrBackPending = false;   // فيه history.back() مجدول (قفلة من زرار داخل التطبيق)

function liftrBackPush(id, closeFn) {
    // نفس النافذة متسجلش مرتين
    for (let i = 0; i < liftrBackStack.length; i++) {
        if (liftrBackStack[i].id === id) { liftrBackStack[i].close = closeFn; return; }
    }
    if (liftrBackStack.length === 0 && !liftrBackSentinel) {
        // أول نافذة: نضيف خطوة واحدة في السجل تكفي كل النوافذ اللي فوق بعضها
        try { history.pushState({ liftrLayer: true }, ''); liftrBackSentinel = true; } catch (e) {}
    }
    liftrBackStack.push({ id: id, close: closeFn });
}

function liftrBackPop(id) {
    for (let i = liftrBackStack.length - 1; i >= 0; i--) {
        if (liftrBackStack[i].id === id) { liftrBackStack.splice(i, 1); break; }
    }
    if (liftrBackStack.length === 0 && liftrBackSentinel && !liftrBackPending) {
        // كل النوافذ اتقفلت من زرار داخل التطبيق: نشيل الخطوة اللي ضفناها من السجل.
        // مؤجلة شوية عشان لو نافذة تانية هتتفتح فورًا (زي فتح شات من بروفايل) تلغيها.
        liftrBackPending = true;
        setTimeout(function () {
            liftrBackPending = false;
            if (liftrBackStack.length === 0 && liftrBackSentinel) {
                liftrBackSentinel = false;
                liftrBackIgnorePop = true;
                try { history.back(); } catch (e) { liftrBackIgnorePop = false; }
            }
        }, 0);
    }
}

window.addEventListener('popstate', function () {
    if (liftrBackIgnorePop) { liftrBackIgnorePop = false; return; }
    if (!liftrBackSentinel) return;
    liftrBackSentinel = false;
    const top = liftrBackStack.pop();
    if (!top) return; // القفلة حصلت من جوه التطبيق قبل كده
    try { top.close(); } catch (e) { console.error('Back close error:', e); }
    if (liftrBackStack.length > 0) {
        // لسه فيه نوافذ مفتوحة تحت: نرجّع الخطوة عشان الرجوع يفضل يقفلها
        try { history.pushState({ liftrLayer: true }, ''); liftrBackSentinel = true; } catch (e) {}
    }
});

// ==========================================
// ريأكشنات على رسايل الشات (اضغط مطوّلاً على الرسالة، أو كليك يمين / دبل كليك على الكمبيوتر)
// ==========================================
const DM_RX_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '🙏'];
const DM_RX_ALL = [
    ['😀', '😀😃😄😁😆😅😂🤣😊😇🙂😉😍🥰😘😋😛😜🤪😎🤩🥳😏😒😞😔😟😕🙁😣😖😫😩🥺😢😭😤😠😡🤬🤯😳🥵🥶😱😨😰😥😓🤗🤔🤭🤫🙄😬😴🤤😷🤒🤕🤢🤮🤧😵🤠🥴😈💀☠️🤡👻👽🤖💩'],
    ['👍', '👍👎👌✌️🤞🤟🤘🤙👈👉👆👇☝️✋🤚🖐️👋🤝🙏👏🙌👐🤲💪🦾✍️💅🫶🫡🫰'],
    ['❤️', '❤️🧡💛💚💙💜🖤🤍🤎💔❣️💕💞💓💗💖💘💝💯💢💥💫💦💨🔥✨⭐🌟🎉🎊🎁🏆🥇🥈🥉🏅🎯'],
    ['🏋️', '🏋️🤸🏃🚴🏊🥊🥋⚽🏀🏈🎾🏐🍗🥩🥚🍌🍎🥤💊🩸⏱️📈📉🚀👑💎🦁🐺🦅🐻🐯'],
    ['🌍', '🌍🌙☀️⛅🌧️⚡❄️🌈🍕🍔🍟🌭🍿🍩🍫☕🍵🎵🎶🎮📱💻📸🎬🚗✈️🏠💰🔔✅❌⚠️❓❗']
];
const DM_RX_ALL_PARSED = DM_RX_ALL.map(c => {
    let list;
    try { list = Array.from(new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(c[1]), x => x.segment); }
    catch (e) { list = Array.from(c[1]); }
    return [c[0], list];
});
let dmRxTimer = null;
let dmRxPickMid = null;
let dmRxPickAt = 0;

async function dmLoadReactions(msgs) {
    try {
        const ids = msgs.map(m => m.id);
        if (!ids.length) { dmRx = {}; dmRxSig = ''; return; }
        const chunks = [];
        for (let i = 0; i < ids.length; i += 80) chunks.push(ids.slice(i, i + 80));
        const results = await Promise.all(chunks.map(c =>
            supabaseClient.from('message_reactions').select('message_id,user_id,emoji').in('message_id', c)));
        const map = {};
        const sig = [];
        for (const r of results) {
            if (r.error) return; // الجدول لسه ما اتعملش أو في مشكلة: سيب اللي معروض زي ما هو
            (r.data || []).forEach(x => {
                (map[x.message_id] = map[x.message_id] || []).push({ user_id: x.user_id, emoji: x.emoji });
                sig.push(x.message_id + x.user_id + x.emoji);
            });
        }
        dmRx = map;
        dmRxSig = sig.sort().join('|');
    } catch (e) { /* تجاهل */ }
}

function dmRxChips(mid) {
    const list = dmRx[mid];
    if (!list || !list.length) return '';
    const me = currentUser && currentUser.id;
    const groups = {};
    list.forEach(r => {
        const g = groups[r.emoji] || (groups[r.emoji] = { n: 0, mine: false });
        g.n++;
        if (r.user_id === me) g.mine = true;
    });
    return '<div class="dm-rx">' + Object.keys(groups).map(e =>
        `<button type="button" class="dm-rx-c${groups[e].mine ? ' mine' : ''}" data-rx="${escapeHtml(e)}">${escapeHtml(e)}${groups[e].n > 1 ? '<b>' + groups[e].n + '</b>' : ''}</button>`
    ).join('') + '</div>';
}

function dmRxClosePicker() {
    const p = document.getElementById('dm-rx-pick');
    if (p) p.remove();
    dmRxPickMid = null;
}

function dmRxOpenPicker(bubble) {
    if (!bubble || !bubble.dataset.mid) return;
    const mid = bubble.dataset.mid;
    if (dmRxPickMid === mid && document.getElementById('dm-rx-pick')) return;
    dmRxClosePicker();
    dmRxPickMid = mid;
    dmRxPickAt = Date.now();
    const mine = (dmRx[mid] || []).find(r => r.user_id === currentUser.id);
    const p = document.createElement('div');
    p.id = 'dm-rx-pick';
    p.className = 'dm-rx-pick';
    p.innerHTML = DM_RX_EMOJIS.map(e =>
        `<button type="button" class="${mine && mine.emoji === e ? 'on' : ''}" data-e="${e}">${e}</button>`).join('') +
        '<button type="button" class="more" data-more="1" aria-label="المزيد">+</button>';
    p.addEventListener('click', ev => {
        if (ev.target.closest('button[data-more]')) { dmRxShowAll(p, bubble); return; }
        const b = ev.target.closest('button[data-e]');
        if (!b) return;
        const m = dmRxPickMid;
        dmRxClosePicker();
        dmRxToggle(m, b.dataset.e);
    });
    document.body.appendChild(p);
    const r = bubble.getBoundingClientRect();
    const w = p.offsetWidth, h = p.offsetHeight;
    let top = r.top - h - 6;
    if (top < 8) top = Math.min(r.bottom + 6, window.innerHeight - h - 8);
    let left = r.left + r.width / 2 - w / 2;
    left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
    p.style.top = top + 'px';
    p.style.left = left + 'px';
}

function dmRxShowAll(p, bubble) {
    p.classList.add('full');
    p.innerHTML = '<div class="dm-rx-tabs">' + DM_RX_ALL_PARSED.map((c, i) =>
        `<button type="button" data-tab="${i}" class="${i === 0 ? 'on' : ''}">${c[0]}</button>`).join('') +
        '</div><div class="dm-rx-grid"></div>';
    const grid = p.querySelector('.dm-rx-grid');
    const fill = i => {
        grid.innerHTML = DM_RX_ALL_PARSED[i][1].map(e => `<button type="button" data-e="${e}">${e}</button>`).join('');
        grid.scrollTop = 0;
        p.querySelectorAll('.dm-rx-tabs button').forEach(b => b.classList.toggle('on', Number(b.dataset.tab) === i));
    };
    fill(0);
    p.onclick = ev => {
        const t = ev.target.closest('button[data-tab]');
        if (t) { fill(Number(t.dataset.tab)); return; }
        const b = ev.target.closest('button[data-e]');
        if (!b) return;
        const m = dmRxPickMid;
        dmRxClosePicker();
        dmRxToggle(m, b.dataset.e);
    };
    const r = bubble.getBoundingClientRect();
    const w = p.offsetWidth, h = p.offsetHeight;
    let top = r.top - h - 6;
    if (top < 8) top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - h - 8));
    let left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, window.innerWidth - w - 8));
    p.style.top = top + 'px';
    p.style.left = left + 'px';
}

async function dmRxToggle(mid, emoji) {
    if (!mid || !currentUser) return;
    dmSelReset();
    const me = currentUser.id;
    const list = dmRx[mid] || [];
    const mine = list.find(r => r.user_id === me);
    // تحديث فوري على الشاشة
    if (mine && mine.emoji === emoji) dmRx[mid] = list.filter(r => r.user_id !== me);
    else dmRx[mid] = list.filter(r => r.user_id !== me).concat([{ user_id: me, emoji }]);
    dmRxSig += '~';
    dmRenderKey = '';
    try {
        let res;
        if (mine && mine.emoji === emoji) {
            res = await supabaseClient.from('message_reactions').delete().eq('message_id', mid).eq('user_id', me);
        } else {
            res = await supabaseClient.from('message_reactions').upsert(
                { message_id: mid, user_id: me, emoji }, { onConflict: 'message_id,user_id' });
        }
        if (res.error) throw res.error;
    } catch (err) {
        console.error('Reaction Error:', err);
        showToast('الريأكشن ماتحفظش، جرب تاني', 'error');
    }
    dmRenderKey = '';
    refreshChat(false);
}

function dmRxBind(box) {
    if (box.dataset.rxBound) return;
    box.dataset.rxBound = '1';
    let sx = 0, sy = 0, fired = false, lastLong = 0;
    const clear = () => { if (dmRxTimer) clearTimeout(dmRxTimer); dmRxTimer = null; };
    // ضغطة مطولة: أول مرة تدخل وضع التحديد (مع الريأكشنات فوق الرسالة)، وبعد كده بتحدد/تلغي الرسالة
    const longAct = b => { lastLong = Date.now(); dmSelLong(b); };
    box.addEventListener('pointerdown', ev => {
        fired = false;
        const b = ev.target.closest('.dm-b[data-mid]');
        if (!b || ev.target.closest('.dm-rx-c') || ev.button > 0) return;
        if (ev.target.closest('.vp') && !dmSelCount()) return;
        sx = ev.clientX; sy = ev.clientY;
        clear();
        dmRxTimer = setTimeout(() => { dmRxTimer = null; fired = true; longAct(b); }, 420);
    });
    box.addEventListener('pointermove', ev => {
        if (dmRxTimer && (Math.abs(ev.clientX - sx) > 10 || Math.abs(ev.clientY - sy) > 10)) clear();
    });
    ['pointerup', 'pointercancel', 'pointerleave'].forEach(t => box.addEventListener(t, clear));
    box.addEventListener('scroll', () => { clear(); if (Date.now() - dmRxPickAt > 900) dmRxClosePicker(); }, { passive: true });
    box.addEventListener('contextmenu', ev => {
        const b = ev.target.closest('.dm-b[data-mid]');
        if (!b) return;
        ev.preventDefault();
        clear();
        if (Date.now() - lastLong < 1000) return; // نفس الضغطة المطولة (أندرويد بيبعت contextmenu كمان)
        longAct(b);
    });
    box.addEventListener('dblclick', ev => {
        const b = ev.target.closest('.dm-b[data-mid]');
        if (b && !dmSelCount() && !ev.target.closest('.vp') && !ev.target.closest('.dm-rx-c')) longAct(b);
    });
    // في وضع التحديد: الضغطة العادية على أي رسالة بتحددها/تلغي تحديدها (حتى الصوتيات والريأكشنات)
    box.addEventListener('click', ev => {
        if (fired) { fired = false; ev.stopPropagation(); ev.preventDefault(); return; }
        if (!dmSelCount()) return;
        const b = ev.target.closest('.dm-b[data-mid]');
        if (!b) return;
        ev.stopPropagation();
        ev.preventDefault();
        dmSelToggle(b.dataset.mid);
    }, true);
    box.addEventListener('click', ev => {
        const c = ev.target.closest('.dm-rx-c');
        if (!c) return;
        const b = c.closest('.dm-b[data-mid]');
        if (b) dmRxToggle(b.dataset.mid, c.dataset.rx);
    });
}

// ==========================================
// وضع التحديد زي واتساب: ضغطة مطولة تحدد الرسالة، والشريط اللي فوق بيتحول لشريط تحديد (إغلاق + العدد + سلة)
// ==========================================
let dmSel = {};

function dmSelCount() { return Object.keys(dmSel).length; }

function dmSelUI() {
    const n = dmSelCount();
    const rbtn = dmEl('dm-sel-reply');
    if (rbtn) rbtn.classList.toggle('hidden', n !== 1);
    const body = dmEl('dm-body');
    const bar = dmEl('dm-selbar');
    if (n === 0) {
        if (body) body.classList.remove('selecting');
        if (bar) bar.classList.add('hidden');
        document.querySelectorAll('#dm-msgs .dm-b.sel').forEach(x => x.classList.remove('sel'));
        return;
    }
    if (body) body.classList.add('selecting');
    if (bar) bar.classList.remove('hidden');
    const t = dmEl('dm-sel-n');
    if (t) t.textContent = String(n);
    document.querySelectorAll('#dm-msgs .dm-b[data-mid]').forEach(x => x.classList.toggle('sel', !!dmSel[x.dataset.mid]));
}

// خروج من وضع التحديد (من X أو زرار الرجوع أو لما نقفل الشات)
function dmSelReset() {
    const had = dmSelCount() > 0;
    dmSel = {};
    dmRxClosePicker();
    dmSelUI();
    liftrBackPop('dm-sel');
    return had;
}

function dmSelToggle(mid) {
    const k = String(mid);
    if (dmSel[k]) delete dmSel[k]; else dmSel[k] = true;
    if (dmSelCount() === 0) { dmSelReset(); return; }
    if (dmSelCount() > 1) dmRxClosePicker();
    dmSelUI();
}

function dmSelLong(b) {
    if (!b || !b.dataset.mid) return;
    if (dmSelCount()) { dmSelToggle(b.dataset.mid); return; }
    dmSel[String(b.dataset.mid)] = true;
    liftrBackPush('dm-sel', dmSelReset);
    dmSelUI();
    dmRxOpenPicker(b); // الريأكشنات السريعة فوق الرسالة (رسالة واحدة بس)
}

// بعد كل تحديث للشات: نشيل من التحديد أي رسالة اتحذفت، ونرجّع شكل التحديد
function dmSelApply(msgs) {
    if (!dmSelCount()) return;
    const live = {};
    msgs.forEach(m => { if (!m.deleted_for_everyone_at) live[String(m.id)] = true; });
    Object.keys(dmSel).forEach(k => { if (!live[k]) delete dmSel[k]; });
    if (dmSelCount() === 0) dmSelReset(); else dmSelUI();
}

document.addEventListener('pointerdown', ev => {
    if (dmRxPickMid && !ev.target.closest('#dm-rx-pick')) dmRxClosePicker();
}, true);

// ==========================================
// حذف الرسايل زي واتساب (حذف لدي / حذف للجميع خلال مدة محددة)
// ==========================================
function dmDelCloseSheet() {
    const w = document.getElementById('dm-del-wrap');
    if (w) w.remove();
}

function dmAskDelete() {
    if (!currentUser) return;
    const msgs = Object.keys(dmSel)
        .map(k => (dmLastRaw || []).find(x => String(x.id) === k))
        .filter(x => x && !x.deleted_for_everyone_at);
    if (!msgs.length) { dmSelReset(); return; }
    dmDelCloseSheet();
    const winMs = DM_DELETE_WINDOW_H * 3600 * 1000;
    // "حذف للجميع" بس لو كل المحدد رسايلك وفي المدة المسموحة
    const within = msgs.every(x => x.sender_id === currentUser.id && (Date.now() - dmTs(x.created_at)) <= winMs);
    const wrap = document.createElement('div');
    wrap.id = 'dm-del-wrap';
    wrap.className = 'dm-del-wrap';
    wrap.innerHTML = `<div class="dm-del-sheet" role="dialog" aria-label="حذف الرسالة">
        <div class="dm-del-title">${msgs.length > 1 ? 'تحذف ' + msgs.length + ' رسايل؟' : 'تحذف الرسالة؟'}</div>
        ${within ? '<button type="button" class="r" data-a="all">حذف للجميع</button>' : ''}
        <button type="button" data-a="me">حذف لدي</button>
        <button type="button" class="c" data-a="x">إلغاء</button>
    </div>`;
    wrap.addEventListener('click', ev => {
        if (ev.target === wrap) { dmDelCloseSheet(); return; }
        const b = ev.target.closest('button[data-a]');
        if (!b) return;
        const a = b.dataset.a;
        dmDelCloseSheet();
        if (a === 'all') { dmSelReset(); dmDeleteForEveryone(msgs); }
        else if (a === 'me') { dmSelReset(); dmDeleteForMe(msgs); }
    });
    document.body.appendChild(wrap);
}

async function dmDeleteForMe(msgs) {
    if (!currentUser || !msgs || !msgs.length) return;
    const ids = msgs.map(x => x.id);
    ids.forEach(i => { dmHiddenIds[String(i)] = true; });
    dmRenderKey = '';
    try {
        const { error } = await supabaseClient.from('dm_hidden_messages').upsert(
            ids.map(i => ({ message_id: i, user_id: currentUser.id })), { onConflict: 'message_id,user_id' });
        if (error) throw error;
        showToast(ids.length > 1 ? 'اتحذفت الرسايل عندك' : 'اتحذفت الرسالة عندك', 'info');
    } catch (err) {
        console.error('Delete For Me Error:', err);
        ids.forEach(i => { delete dmHiddenIds[String(i)]; });
        dmRenderKey = '';
        const m = String((err && err.message) || '');
        if (m.indexOf('dm_hidden_messages') !== -1) showToast('الحذف محتاج تشغّل ملف الـ SQL الجديد الأول', 'error');
        else showToast('مش قادر أحذف، جرب تاني', 'error');
    }
    refreshChat(false);
}

async function dmDeleteForEveryone(msgs) {
    if (!currentUser || !msgs || !msgs.length) return;
    const mineOnly = msgs.filter(x => x.sender_id === currentUser.id);
    let okCount = 0;
    let firstErr = '';
    const files = [];
    for (const msg of mineOnly) {
        try {
            const { error } = await supabaseClient.rpc('dm_delete_for_everyone', { p_message_id: msg.id });
            if (error) throw error;
            okCount++;
            if (msg.voice_path) files.push(msg.voice_path);
        } catch (err) {
            console.error('Delete For All Error:', err);
            if (!firstErr) firstErr = String((err && err.message) || 'err');
        }
    }
    if (files.length) {
        // مسح الملفات الصوتية من التخزين (لو المسح فشل الملف بيفضل يتيم في التخزين من غير ما يظهر لأي حد)
        try { await supabaseClient.storage.from('dm-voice').remove(files); } catch (e) { /* تجاهل */ }
    }
    if (!firstErr) {
        showToast(okCount > 1 ? 'اتحذفت الرسايل للجميع' : 'اتحذفت الرسالة للجميع', 'info');
    } else if (firstErr.indexOf('dm_delete_for_everyone') !== -1) showToast('الحذف للجميع محتاج تشغّل ملف الـ SQL الجديد الأول', 'error');
    else if (firstErr.indexOf('window_expired') !== -1) showToast('عدّى وقت الحذف للجميع. تقدر تحذفها ليك بس', 'error');
    else if (firstErr.indexOf('only_sender') !== -1) showToast('تقدر تحذف للجميع رسايلك انت بس', 'error');
    else showToast('مش قادر أحذف الرسالة، جرب تاني', 'error');
    dmRenderKey = '';
    refreshChat(false);
}
