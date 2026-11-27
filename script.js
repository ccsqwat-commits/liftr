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

        if (session) {
            currentUser = session.user;
            await enterApp();
        } else {
            showAuth();
        }
    } catch (err) {
        console.error('Session Error:', err);
        showAuth();
    }

    // لو رجع من جوجل أو الجلسة اتغيرت
    supabaseClient.auth.onAuthStateChange(async (event, session) => {
        if (event === 'SIGNED_IN' && session && !currentUser) {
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
async function enterApp() {
    showApp();
    try {
        await loadExerciseCatalogue();
        renderExerciseCarousel('all');
        await Promise.all([loadProfile(), loadFeed(), loadChallenges()]);
        if (currentSelectedExerciseId) await loadLeaderboard(currentSelectedExerciseId);
        loadSuggestions();
        setupAvatarCropEvents();
        startBell();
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
        title.innerText = 'تسجيل الدخول';
        submitBtn.innerText = 'دخول';
        switchMsg.innerText = 'ليس لديك حساب؟';
        switchLink.innerText = 'إنشاء حساب جديد';
        signupFields.style.display = 'none';
    } else {
        title.innerText = 'إنشاء حساب جديد';
        submitBtn.innerText = 'تسجيل';
        switchMsg.innerText = 'لديك حساب بالفعل؟';
        switchLink.innerText = 'تسجيل الدخول';
        signupFields.style.display = 'block';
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
    tabs.forEach(id => {
        const el = document.getElementById(id);
        if (el) el.classList.add('hidden');
    });

    document.querySelectorAll('.nav-link').forEach(item => item.classList.remove('active'));

    const targetTab = document.getElementById(tabId);
    if (targetTab) targetTab.classList.remove('hidden');

    const targetNav = document.getElementById(navId);
    if (targetNav) targetNav.classList.add('active');
}

// ==========================================
// 6. كتالوج التمارين (من الداتابيز)
// ==========================================
async function loadExerciseCatalogue() {
    const { data, error } = await supabaseClient
        .from('exercises')
        .select('id, name, muscle_group, sort_order')
        .order('sort_order', { ascending: true })
        .order('name', { ascending: true });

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
        }
    }

    if (!currentSelectedExerciseId && exercisesCache.length > 0) {
        currentSelectedExerciseId = exercisesCache[0].id;
    }
}

function filterMuscleGroup(chipEl, category) {
    document.querySelectorAll('.chip-item').forEach(c => c.classList.remove('active'));
    chipEl.classList.add('active');
    renderExerciseCarousel(category);
}

function renderExerciseCarousel(category) {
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

    if (currentSelectedExerciseId) {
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
async function loadLeaderboard(exerciseId) {
    const listContainer = document.getElementById('leaderboard-list-container');
    const podiumContainer = document.getElementById('podium-section');
    if (!listContainer || !podiumContainer) return;

    const emptyStateHtml = `
        <div style="text-align:center; padding:40px 20px; background: var(--bg-card); border: 1px dashed var(--border); border-radius: 14px;">
            <h2 style="font-size: 30px; margin-bottom: 10px;">🏋️‍♂️</h2>
            <h3 style="font-size: 14px; color: var(--text-main); margin-bottom: 4px;">لا توجد أرقام قياسية هنا بعد</h3>
            <p style="font-size: 12px; color: var(--text-sub);">كن أنت الأول في هذا التمرين! 💪</p>
        </div>`;

    try {
        // بنجيب الأرقام الموثقة للتمرين، وكل رقم معاه صاحب البروفايل
        const { data, error } = await supabaseClient
            .from('records')
            .select('id,user_id,weight_kg,reps,created_at,profiles!records_user_id_fkey(full_name, is_verified,gym_name,avatar_url)')
            .eq('exercise_id', exerciseId)
            .eq('verification_status', 'approved')
            .order('weight_kg', { ascending: false })
            .order('reps', { ascending: false })
            .limit(100);

        if (error) throw error;

        // أحسن رقم لكل عضو (مش كل سجلاته)
        const bestPerMember = [];
        const seen = new Set();
        (data || []).forEach(row => {
            if (seen.has(row.user_id)) return;
            seen.add(row.user_id);
            bestPerMember.push(row);
        });

        if (bestPerMember.length === 0) {
            podiumContainer.innerHTML = '';
            listContainer.innerHTML = emptyStateHtml;
            document.getElementById('target-banner-title').innerText = 'ترتيبك — لا يوجد منافسين حالياً';
            document.getElementById('target-gap-text').innerText = 'سجل رقمك الأول!';
            document.getElementById('target-current-weight').innerText = 'لا يوجد أوزان مسجلة';
            return;
        }

        const top3 = bestPerMember.slice(0, 3);
        const rest = bestPerMember.slice(3);

        // ===== المنصة (أول 3) =====
        podiumContainer.innerHTML = top3
            .map((row, index) => {
                const profile = row.profiles || {};
                const rank = index + 1;
                return `
                    <div class="podium-card rank-${rank}" onclick="openUserProfile('${escapeHtml(row.user_id)}')">
                        <div class="podium-avatar">${avatarInner(profile.avatar_url, profile.full_name)}</div>
                        <div class="podium-name">${escapeHtml(profile.full_name || 'عضو')}${vBadge(profile)}</div>
                        <div class="podium-score">${escapeHtml(row.weight_kg)}</div>
                        <div class="podium-unit">كجم × ${escapeHtml(row.reps)}</div>
                    </div>`;
            })
            .join('');

        // ===== باقي القائمة =====
        listContainer.innerHTML = rest.length === 0
            ? ''
            : rest
                  .map((row, index) => {
                      const profile = row.profiles || {};
                      const rank = index + 4;
                      const isMe = currentUser && row.user_id === currentUser.id;
                      return `
                        <div class="list-card clickable ${isMe ? 'user-me' : ''}" onclick="openUserProfile('${escapeHtml(row.user_id)}')">
                            <div class="list-left">
                                <div class="rank-badge">${rank}</div>
                                <div class="mini-avatar">${avatarInner(profile.avatar_url, profile.full_name)}</div>
                                <div class="user-meta">
                                    <h4>${escapeHtml(profile.full_name || 'عضو')}${vBadge(profile)}</h4>
                                    <p>${escapeHtml(profile.gym_name || 'بدون جيم')} • ${escapeHtml(row.reps)} تكرار</p>
                                </div>
                            </div>
                            <div class="weight-display">${escapeHtml(row.weight_kg)} <span class="unit">KG</span></div>
                        </div>`;
                  })
                  .join('');

        // ===== بانر "المنافس المباشر" =====
        const myIndex = bestPerMember.findIndex(row => currentUser && row.user_id === currentUser.id);
        const bannerTitle = document.getElementById('target-banner-title');
        const bannerGap = document.getElementById('target-gap-text');
        const bannerWeight = document.getElementById('target-current-weight');

        if (myIndex === -1) {
            bannerTitle.innerText = `ترتيبك — مش مسجل في ${bestPerMember.length} متسابق`;
            bannerGap.innerText = 'سجل رقمك الأول!';
            bannerWeight.innerText = 'لا يوجد أوزان مسجلة';
        } else if (myIndex === 0) {
            bannerTitle.innerText = `ترتيبك — #1 من ${bestPerMember.length} 🔥`;
            bannerGap.innerText = 'إنت الأول، حافظ على مكانك!';
            bannerWeight.innerText = `أفضل رقم ليك: ${bestPerMember[0].weight_kg} كجم`;
        } else {
            const me = bestPerMember[myIndex];
            const above = bestPerMember[myIndex - 1];
            const gap = (Number(above.weight_kg) - Number(me.weight_kg)).toFixed(1);
            bannerTitle.innerText = `ترتيبك — #${myIndex + 1} من ${bestPerMember.length}`;
            bannerGap.innerText = `فاضلك ${gap} كجم تسبق اللي فوقك`;
            bannerWeight.innerText = `أفضل رقم ليك: ${me.weight_kg} كجم`;
        }
    } catch (err) {
        console.error('Leaderboard Error:', err);
        podiumContainer.innerHTML = '';
        listContainer.innerHTML = `
            <div style="text-align:center; padding:20px; color:var(--text-sub); font-size:13px;">
                مش قادر أجيب الترتيب: ${escapeHtml(err.message)}
            </div>`;
    }
}

// ==========================================
// 8. البروفايل الشخصي (من وإلى الداتابيز)
// ==========================================
async function loadProfile() {
    const { data, error } = await supabaseClient
        .from('profiles')
        .select('id, full_name, is_verified, gym_name, bio, body_weight, height, training_experience, avatar_url, role')
        .eq('id', currentUser.id)
        .maybeSingle();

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
    await renderProfilePRs();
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

function updateProfileUI() {
    if (!currentUser) return;

    const name = userProfile.full_name || (currentUser.email || 'عضو').split('@')[0];

    document.getElementById('profile-name-text').innerHTML =
        `${escapeHtml(name)}${vBadge(userProfile)}`;
    document.getElementById('profile-avatar-char').innerHTML = avatarInner(userProfile.avatar_url, name);

    document.getElementById('app-header-gym').innerText = userProfile.gym_name || 'جيمك';
    document.getElementById('user-gym-name').innerText = `📍 ${userProfile.gym_name || 'لم يتم تحديد الجيم'}`;
    document.getElementById('user-bio-text').innerText = userProfile.bio || 'لا يوجد بايو';

    document.getElementById('body-weight-val').innerText =
        userProfile.body_weight ? `${userProfile.body_weight} kg` : 'غير محدد';
    document.getElementById('body-height-val').innerText =
        userProfile.height ? `${userProfile.height} cm` : 'غير محدد';
    document.getElementById('body-exp-val').innerText =
        EXPERIENCE_LABELS[userProfile.training_experience] || 'غير محدد';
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

    document.getElementById('edit-profile-modal').classList.remove('hidden');
}

function closeEditProfileModal() {
    document.getElementById('edit-profile-modal').classList.add('hidden');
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
            .update({
                full_name: nameValue,
                gym_name: gymValue || null,
                bio: bioValue || null,
                body_weight: weight,
                height: height,
                training_experience: expValue || null
            })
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
            btn.innerText = 'حفظ التغييرات 💾';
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
            approved: { text: '✓ معتمد', style: '' },
            pending: { text: '⏳ قيد المراجعة', style: 'background: rgba(255,171,0,0.12); color: var(--warning); border-color: rgba(255,171,0,0.3);' },
            rejected: { text: '✕ مرفوض', style: 'background: rgba(255,23,68,0.12); color: #FF1744; border-color: rgba(255,23,68,0.3);' }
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
                                    <span class="verified-tag" style="${status.style}">${status.text}</span>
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

        // بنمسح البوستات القديمة بس (مش الفيد كله)
        container.querySelectorAll('.post-card').forEach(el => el.remove());

        if (!data || data.length === 0) {
            if (emptyState) emptyState.style.display = 'block';
            return;
        }

        if (emptyState) emptyState.style.display = 'none';

        const statusLabel = {
            approved: { text: '✓ معتمد', style: '' },
            pending: { text: '⏳ قيد المراجعة', style: 'background: rgba(255,171,0,0.12); color: var(--warning); border-color: rgba(255,171,0,0.3);' },
            rejected: { text: '✕ مرفوض', style: 'background: rgba(255,23,68,0.12); color: #FF1744; border-color: rgba(255,23,68,0.3);' }
        };

        const html = data
            .map(row => {
                const profile = row.profiles || {};
                const exerciseName = row.exercises ? row.exercises.name : 'تمرين';
                const status = statusLabel[row.verification_status] || statusLabel.pending;
                const videoUrl = safeUrl(row.video_url);

                const videoBlock = videoUrl
                    ? `<a href="${escapeHtml(videoUrl)}" target="_blank" rel="noopener noreferrer" class="video-box-mock" style="text-decoration:none;">
                           <div class="play-btn-circle">
                               <svg width="18" height="18" viewBox="0 0 24 24" fill="#fff"><polygon points="8,5 19,12 8,19"></polygon></svg>
                           </div>
                           <div class="video-mock-text">شاهد فيديو الإثبات</div>
                       </a>`
                    : '';

                return `
                    <div class="post-card">
                        <div class="post-header">
                            <div class="post-author-info">
                                <div class="author-avatar clickable" onclick="openUserProfile('${escapeHtml(row.user_id)}')">${avatarInner(profile.avatar_url, profile.full_name)}</div>
                                <div>
                                    <h4 class="author-name">
                                        ${escapeHtml(profile.full_name || 'عضو')}${vBadge(profile)}
                                        ${row.verification_status === 'approved' ? '' : `<span class="verified-tag" style="${status.style}">${status.text}</span>`}
                                    </h4>
                                    <p class="post-time">${escapeHtml(timeAgo(row.created_at))} • ${escapeHtml(profile.gym_name || 'بدون جيم')}</p>
                                </div>
                            </div>
                        </div>
                        <p class="post-body">تم تسجيل رقم قياسي جديد في تمرين <strong>${escapeHtml(exerciseName)} (${escapeHtml(row.weight_kg)} KG × ${escapeHtml(row.reps)})</strong> 🚀💪</p>
                        ${videoBlock}
                    </div>`;
            })
            .join('');

        // أول عنصر في التاب هو الهيدر، فالبوستات بتيجي بعده
        container.insertAdjacentHTML('beforeend', html);
    } catch (err) {
        console.error('Feed Error:', err);
        if (emptyState) {
            emptyState.style.display = 'block';
            emptyState.querySelector('h3').innerText = 'مش قادر أجيب النشاطات';
            emptyState.querySelector('p').innerText = err.message;
        }
    }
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

function handleVideoSelected(input) {
    const dropzone = document.getElementById('upload-zone');
    const statusTitle = document.getElementById('upload-status-title');

    if (!input.files || input.files.length === 0) return;

    const file = input.files[0];
    const maxBytes = 50 * 1024 * 1024;

    if (!file.type.startsWith('video/')) {
        showToast('الملف لازم يكون فيديو', 'error');
        input.value = '';
        return;
    }

    if (file.size > maxBytes) {
        showToast('الفيديو أكبر من 50 ميجا، قصره شوية', 'error');
        input.value = '';
        return;
    }

    dropzone.classList.add('selected');
    statusTitle.innerText = `✓ تم اختيار: ${file.name}`;
    showToast('تم اختيار الفيديو بنجاح!');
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

        // 3) نظّف الفورم
        document.getElementById('pr-weight-input').value = '';
        document.getElementById('pr-reps-input').value = '';
        fileInput.value = '';
        document.getElementById('upload-zone').classList.remove('selected');
        document.getElementById('upload-status-title').innerText = 'اضغط لاختيار فيديو التمرين من المعرض';

        // 4) حدّث الفيد والبروفايل والترتيب
        await Promise.all([loadFeed(), renderProfilePRs(), loadProfileStats()]);
        await loadLeaderboard(currentSelectedExerciseId);

        switchTab('nav-feed', 'tab-feed');
        showToast('تم رفع الفيديو وحفظ الرقم! 🔥');
    } catch (error) {
        console.error('PR Submit Error:', error);
        showToast('مشكلة في حفظ الرقم: ' + error.message, 'error');
    } finally {
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.innerText = 'إرسال الفيديو للتحقق والكابتن المراجع 🚀';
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
            .select('id, full_name, is_verified, gym_name, avatar_url')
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
                            <p>${escapeHtml(p.gym_name || 'بدون جيم')}</p>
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
            <div class="section-header"><h3>ناس ممكن تعرفهم 👥</h3></div>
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
    body.innerHTML = '<div class="search-note">بيحمّل...</div>';

    try {
        const [profileRes, followersRes, followingRes, recordsRes, relRes] = await Promise.all([
            supabaseClient.from('profiles')
                .select('id, full_name, is_verified, gym_name, bio, body_weight, height, training_experience, avatar_url')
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
        const prHtml = records.length === 0
            ? '<div class="search-note">مفيش أرقام معتمدة لسه</div>'
            : records.map(r => `
                <div class="list-card" style="margin-bottom:8px;">
                    <div class="user-meta"><h4>${escapeHtml(r.exercises ? r.exercises.name : 'تمرين')}</h4>
                    <p>${escapeHtml(r.reps)} تكرار • ${escapeHtml(timeAgo(r.created_at))}</p></div>
                    <div class="weight-display">${escapeHtml(r.weight_kg)} <span class="unit">KG</span></div>
                </div>`).join('');

        body.innerHTML = `
            <div class="uv-head">
                <div class="profile-avatar-lg">${avatarInner(p.avatar_url, p.full_name)}</div>
                <h3 class="profile-name">${escapeHtml(p.full_name || 'عضو')}${vBadge(p)}</h3>
                <p class="profile-gym-tag">📍 ${escapeHtml(p.gym_name || 'بدون جيم')}</p>
                ${p.bio ? `<p class="profile-bio">${escapeHtml(p.bio)}</p>` : ''}
            </div>
            <div class="stats-grid social-stats">
                <div class="stat-card clickable" onclick="openFollowList('${escapeHtml(p.id)}', 'followers')"><div class="val">${followersRes.count || 0}</div><div class="lbl">متابعون</div></div>
                <div class="stat-card clickable" onclick="openFollowList('${escapeHtml(p.id)}', 'following')"><div class="val">${followingRes.count || 0}</div><div class="lbl">يتابع</div></div>
                <div class="stat-card"><div class="val">${records.length}</div><div class="lbl">إنجاز معتمد</div></div>
            </div>
            <div class="stats-grid social-stats">
                <div class="stat-card"><div class="val">${p.body_weight ? escapeHtml(p.body_weight) + ' kg' : '—'}</div><div class="lbl">الوزن</div></div>
                <div class="stat-card"><div class="val">${p.height ? escapeHtml(p.height) + ' cm' : '—'}</div><div class="lbl">الطول</div></div>
                <div class="stat-card"><div class="val" style="font-size:14px;">${escapeHtml(EXPERIENCE_LABELS[p.training_experience] || '—')}</div><div class="lbl">الخبرة</div></div>
            </div>
            <div id="follow-btn-area"></div>
            ${(userProfile && userProfile.role === 'admin') ? `<button id="verify-btn" class="btn-edit-profile" style="width:100%;margin-top:10px;" onclick="toggleVerified('${escapeHtml(p.id)}', ${p.is_verified ? 'false' : 'true'})">${p.is_verified ? '✕ شيل التوثيق من الحساب' : '✓ وثّق الحساب'}</button>` : ''}
            <div class="section-header" style="margin-top:14px;"><h3>الأرقام المعتمدة 🏆</h3></div>
            ${prHtml}`;
        renderFollowButton(relRes.data ? relRes.data.status : null);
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
    viewedUserId = null;
    loadSuggestions();
}

function renderFollowButton(status) {
    const area = document.getElementById('follow-btn-area');
    if (!area) return;
    if (status === 'accepted') {
        area.innerHTML = '<button class="btn-follow-toggle following" onclick="unfollowUser()">✓ بتتابعه (إلغاء المتابعة)</button>';
    } else if (status === 'pending') {
        area.innerHTML = '<button class="btn-follow-toggle following" onclick="unfollowUser()">⏳ تم إرسال الطلب (إلغاء)</button>';
    } else {
        area.innerHTML = '<button class="btn-primary-block" onclick="sendFollowRequest()">طلب متابعة ➕</button>';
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
    body.innerHTML = '<div class="search-note">بيحمّل...</div>';

    try {
        // متابعون: الناس اللي بيتابعوه (follower). يتابع: الناس اللي هو بيتابعهم (following)
        const personCol = isFollowers ? 'follower_id' : 'following_id';
        const ownerCol = isFollowers ? 'following_id' : 'follower_id';
        const fk = isFollowers ? 'follows_follower_id_fkey' : 'follows_following_id_fkey';

        const { data, error } = await supabaseClient
            .from('follows')
            .select(`${personCol}, created_at, profiles!${fk}(full_name, is_verified, gym_name, avatar_url)`)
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
                                <p>${escapeHtml(p.gym_name || 'بدون جيم')}</p>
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
    return { requests: reqRes.data || [], reviews: recRes.data || [] };
}

async function refreshBell() {
    if (!currentUser) return;
    try {
        const { requests, reviews } = await fetchNotifications();
        const seen = Number(localStorage.getItem(seenKey()) || 0);
        const newReview = reviews.some(r => new Date(r.reviewed_at).getTime() > seen);
        const dot = document.getElementById('bell-dot');
        if (dot) dot.classList.toggle('hidden', !(requests.length > 0 || newReview));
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
    if (bellTimer) clearInterval(bellTimer);
    bellTimer = null;
}

async function openNotifications() {
    const modal = document.getElementById('notif-modal');
    const list = document.getElementById('notif-list');
    modal.classList.remove('hidden');
    list.innerHTML = '<div class="search-note">بيحمّل...</div>';
    try {
        const { requests, reviews } = await fetchNotifications();
        localStorage.setItem(seenKey(), String(Date.now()));

        let html = '';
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
                        <h4>${ok ? '✅ اتوثق رقمك' : '❌ اترفض رقمك'}</h4>
                        <p>${escapeHtml(name)} • ${escapeHtml(r.weight_kg)} كجم × ${escapeHtml(r.reps)} • ${escapeHtml(timeAgo(r.reviewed_at))}</p>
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
    return (p && p.is_verified) ? ' <span class="verified-tag">✓ موثق</span>' : '';
}

function updateAdminUI() {
    const btn = document.getElementById('admin-open-btn');
    if (btn) btn.classList.toggle('hidden', userProfile.role !== 'admin');
}

function openAdminTab() {
    if (userProfile.role !== 'admin') return;
    switchTab('nav-profile', 'tab-admin');
    loadAdminQueue();
}

function closeAdminTab() {
    switchTab('nav-profile', 'tab-profile');
}

async function loadAdminQueue() {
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
            box.innerHTML = '<p class="admin-note">مفيش أرقام مستنية مراجعة 👌</p>';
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
