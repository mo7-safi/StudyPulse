// ============================================================
// app.js – StudyPulse Full Logic (Firebase v9 Modular)
// ============================================================
// IMPORTANT: Replace the firebaseConfig below with YOUR config!
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc,
  onSnapshot, arrayUnion, arrayRemove, serverTimestamp, query, orderBy,
  increment, where, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// ──────────────────────────────────────────────────────────
// 🔥 FIREBASE CONFIG — استبدل هذا بإعداداتك الحقيقية
// ──────────────────────────────────────────────────────────


const firebaseConfig = {
  apiKey: "AIzaSyA5tqBGI7_6SF6EToxa3gia3bQUHDh77zI",
  authDomain: "studypulse-5fa5e.firebaseapp.com",
  projectId: "studypulse-5fa5e",
  storageBucket: "studypulse-5fa5e.firebasestorage.app",
  messagingSenderId: "883748946474",
  appId: "1:883748946474:web:808ccf10e1824573873953",
  measurementId: "G-NZSKQEVL8P"
};

const app = initializeApp(firebaseConfig);
const db  = getFirestore(app);

// ──────────────────────────────────────────────────────────
// 🌍 Global State
// ──────────────────────────────────────────────────────────
let currentUser   = null;   // { uid, username, displayName, points, level, streak, lastStudyDate }
let activeTimers  = {};     // uid → intervalId
let radarUnsub    = null;
let subjectsUnsub = null;
let currentSubjectId   = null;
let currentLectureId   = null;
let currentLectureName = null;
let isRegisterMode = false;

// ──────────────────────────────────────────────────────────
// 🔐 AUTH — Custom username/password stored in Firestore
// ──────────────────────────────────────────────────────────
window.toggleRegister = function() {
  isRegisterMode = !isRegisterMode;
  const nameField = document.getElementById('login-name-field');
  const btn       = document.getElementById('login-btn');
  const toggle    = document.getElementById('toggle-register');
  if (isRegisterMode) {
    nameField.classList.remove('hidden');
    btn.textContent = 'إنشاء حساب';
    toggle.innerHTML = 'لديك حساب؟ <span class="text-purple-400">تسجيل الدخول</span>';
  } else {
    nameField.classList.add('hidden');
    btn.textContent = 'تسجيل الدخول';
    toggle.innerHTML = 'ليس لديك حساب؟ <span class="text-purple-400">سجّل الآن</span>';
  }
};

window.handleLogin = async function() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const errEl    = document.getElementById('login-error');
  errEl.classList.add('hidden');

  if (!username || !password) {
    showLoginError('يرجى ملء جميع الحقول'); return;
  }

  const btn = document.getElementById('login-btn');
  btn.textContent = '...'; btn.disabled = true;

  try {
    if (isRegisterMode) {
      // Register
      const displayName = document.getElementById('login-displayname').value.trim() || username;
      const userRef = doc(db, 'users', username);
      const snap    = await getDoc(userRef);
      if (snap.exists()) {
        showLoginError('اسم المستخدم مأخوذ، جرب غيره'); btn.textContent = 'إنشاء حساب'; btn.disabled = false; return;
      }
      const today = getTodayStr();
      await setDoc(userRef, {
        username, displayName, password,
        points: 0, level: 1, streak: 0,
        lastStudyDate: '', createdAt: serverTimestamp()
      });
      currentUser = { uid: username, username, displayName, points: 0, level: 1, streak: 0, lastStudyDate: '' };
      toast('🎉 تم إنشاء حسابك بنجاح! مرحباً ' + displayName, 'success');
    } else {
      // Login
      const userRef = doc(db, 'users', username);
      const snap    = await getDoc(userRef);
      if (!snap.exists() || snap.data().password !== password) {
        showLoginError('خطأ في اسم المستخدم أو كلمة المرور'); btn.textContent = 'تسجيل الدخول'; btn.disabled = false; return;
      }
      const data = snap.data();
      currentUser = { uid: username, username, displayName: data.displayName, points: data.points || 0, level: data.level || 1, streak: data.streak || 0, lastStudyDate: data.lastStudyDate || '' };
      toast('👋 أهلاً بعودتك، ' + data.displayName + '!', 'success');
    }

    // Update streak
    await updateStreak();
    initApp();

  } catch (e) {
    console.error(e);
    showLoginError('حدث خطأ، تحقق من اتصالك'); btn.textContent = isRegisterMode ? 'إنشاء حساب' : 'تسجيل الدخول'; btn.disabled = false;
  }
};

function showLoginError(msg) {
  const el = document.getElementById('login-error');
  el.textContent = msg; el.classList.remove('hidden');
  const btn = document.getElementById('login-btn');
  btn.textContent = isRegisterMode ? 'إنشاء حساب' : 'تسجيل الدخول';
  btn.disabled = false;
}

window.logout = function() {
  // Remove from radar if studying
  if (currentUser) {
    const radarRef = doc(db, 'radar', currentUser.uid);
    updateDoc(radarRef, { isStudying: false }).catch(() => {});
  }
  currentUser = null;
  if (radarUnsub)    radarUnsub();
  if (subjectsUnsub) subjectsUnsub();
  Object.values(activeTimers).forEach(clearInterval);
  activeTimers = {};
  document.getElementById('app').classList.add('hidden');
  document.getElementById('login-screen').style.display = 'flex';
  toast('تم تسجيل الخروج', 'info');
};

// ──────────────────────────────────────────────────────────
// 📅 Streak System
// ──────────────────────────────────────────────────────────
function getTodayStr() {
  return new Date().toISOString().split('T')[0];
}

async function updateStreak() {
  const today    = getTodayStr();
  const yesterday = new Date(Date.now() - 86400000).toISOString().split('T')[0];
  const userRef  = doc(db, 'users', currentUser.uid);

  if (currentUser.lastStudyDate === today) return; // already counted

  let newStreak = currentUser.streak;
  if (currentUser.lastStudyDate === yesterday) {
    newStreak += 1;
  } else if (currentUser.lastStudyDate !== today) {
    newStreak = 1; // reset
  }

  currentUser.streak = newStreak;
  currentUser.lastStudyDate = today;
  await updateDoc(userRef, { streak: newStreak, lastStudyDate: today });
}

// ──────────────────────────────────────────────────────────
// 🚀 INIT APP
// ──────────────────────────────────────────────────────────
function initApp() {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app').classList.remove('hidden');
  updateNavbarUI();
  listenSubjects();
  listenRadar();
  showSection('subjects-section');
}

function updateNavbarUI() {
  if (!currentUser) return;
  document.getElementById('navbar-username').textContent = currentUser.displayName;
  document.getElementById('user-points').textContent     = currentUser.points;
  document.getElementById('user-level').textContent      = currentUser.level;
  document.getElementById('streak-count').textContent    = currentUser.streak;
}

// ──────────────────────────────────────────────────────────
// 🧭 NAV SECTIONS
// ──────────────────────────────────────────────────────────
window.showSection = function(id) {
  ['radar-section', 'subjects-section', 'leaderboard-section'].forEach(s => {
    document.getElementById(s).classList.add('hidden');
  });
  ['nav-radar', 'nav-subjects', 'nav-board'].forEach(n => {
    document.getElementById(n).classList.remove('active');
  });
  document.getElementById(id).classList.remove('hidden');
  const navMap = { 'radar-section': 'nav-radar', 'subjects-section': 'nav-subjects', 'leaderboard-section': 'nav-board' };
  document.getElementById(navMap[id]).classList.add('active');

  if (id === 'leaderboard-section') loadLeaderboard();
};

// ──────────────────────────────────────────────────────────
// 📡 RADAR — Real-time active students
// ──────────────────────────────────────────────────────────
function listenRadar() {
  const q = query(collection(db, 'radar'), where('isStudying', '==', true));
  radarUnsub = onSnapshot(q, snap => {
    const students = [];
    snap.forEach(d => students.push({ id: d.id, ...d.data() }));
    renderRadar(students);
  });
}

function renderRadar(students) {
  const loadEl  = document.getElementById('radar-loading');
  const emptyEl = document.getElementById('radar-empty');
  const listEl  = document.getElementById('radar-list');
  const countEl = document.getElementById('active-count');

  loadEl.classList.add('hidden');
  countEl.textContent = students.length + ' طالب نشط';

  if (students.length === 0) {
    emptyEl.classList.remove('hidden');
    listEl.classList.add('hidden');
    return;
  }
  emptyEl.classList.add('hidden');
  listEl.classList.remove('hidden');
  listEl.innerHTML = '';

  students.forEach(s => {
    const endsAt  = s.endsAt?.toDate ? s.endsAt.toDate() : new Date(s.endsAt);
    const card    = document.createElement('div');
    card.className = 'radar-card rounded-2xl p-4 card-appear flex-shrink-0';
    card.innerHTML = `
      <div class="flex items-center gap-2 mb-2">
        <span class="pulse-dot"></span>
        <span class="font-bold text-sm text-white">${escHtml(s.displayName)}</span>
      </div>
      <div class="text-xs text-gray-400 mb-1">📚 ${escHtml(s.subjectName || '')}</div>
      <div class="text-xs text-gray-300 mb-2">📝 ${escHtml(s.lectureName || '')}</div>
      <div class="text-xs text-cyan-400 font-mono" id="timer-${s.id}">⏱ جاري الحساب...</div>
    `;
    listEl.appendChild(card);
    startCountdown('timer-' + s.id, endsAt, s.id);
  });
}

function startCountdown(elId, endsAt, uid) {
  if (activeTimers[elId]) clearInterval(activeTimers[elId]);
  const tick = () => {
    const el   = document.getElementById(elId);
    if (!el) { clearInterval(activeTimers[elId]); return; }
    const diff = Math.max(0, Math.floor((endsAt - Date.now()) / 1000));
    if (diff === 0) {
      el.textContent = '✅ انتهت الجلسة';
      clearInterval(activeTimers[elId]);
      // Mark as not studying
      const radarRef = doc(db, 'radar', uid);
      updateDoc(radarRef, { isStudying: false }).catch(() => {});
      return;
    }
    const m = Math.floor(diff / 60).toString().padStart(2, '0');
    const s = (diff % 60).toString().padStart(2, '0');
    el.textContent = `⏱ ${m}:${s} متبقي`;
  };
  tick();
  activeTimers[elId] = setInterval(tick, 1000);
}

// ──────────────────────────────────────────────────────────
// 📚 SUBJECTS — Real-time
// ──────────────────────────────────────────────────────────
function listenSubjects() {
  const q = query(collection(db, 'subjects'), orderBy('createdAt', 'desc'));
  subjectsUnsub = onSnapshot(q, snap => {
    const badge = document.getElementById('subjects-loading-badge');
    badge.classList.add('hidden');
    const subjects = [];
    snap.forEach(d => subjects.push({ id: d.id, ...d.data() }));
    renderSubjects(subjects);
  }, err => {
    console.error(err);
    toast('خطأ في تحميل المواد', 'error');
  });
}

async function renderSubjects(subjects) {
  const grid    = document.getElementById('subjects-grid');
  const emptyEl = document.getElementById('subjects-empty');
  grid.innerHTML = '';

  if (subjects.length === 0) {
    emptyEl.classList.remove('hidden'); return;
  }
  emptyEl.classList.add('hidden');

  for (const subj of subjects) {
    // Fetch lectures to calculate progress
    const lecturesSnap = await getDocs(collection(db, 'subjects', subj.id, 'lectures'));
    const lectures     = [];
    lecturesSnap.forEach(d => lectures.push({ id: d.id, ...d.data() }));
    const total     = lectures.length;
    const completed = lectures.filter(l => (l.finishedBy || []).includes(currentUser.uid)).length;
    const pct       = total > 0 ? Math.round((completed / total) * 100) : 0;

    const card = document.createElement('div');
    card.className = 'glass-card rounded-2xl p-5 cursor-pointer card-appear';
    card.style.animationDelay = (subjects.indexOf(subj) * 0.05) + 's';
    card.innerHTML = `
      <div class="flex items-start justify-between mb-3">
        <div>
          <h3 class="font-black text-base text-white leading-tight">${escHtml(subj.name)}</h3>
          <p class="text-xs text-gray-400 mt-1">${total} محاضرة</p>
        </div>
        <div class="text-2xl">${getSubjectEmoji(subj.name)}</div>
      </div>
      <div class="mb-2 flex justify-between items-center text-xs text-gray-400">
        <span>الإنجاز</span>
        <span class="font-bold ${pct === 100 ? 'text-green-400' : 'text-purple-300'}">${pct}%</span>
      </div>
      <div class="w-full bg-white/5 rounded-full h-2">
        <div class="progress-bar-inner h-2" style="width:${pct}%"></div>
      </div>
      ${pct === 100 ? '<div class="mt-3 text-center text-xs text-green-400 font-bold bounce-in">🎉 أنهيت هذه المادة!</div>' : ''}
    `;
    card.onclick = () => openLecturesModal(subj.id, subj.name);
    grid.appendChild(card);
  }
}

function getSubjectEmoji(name) {
  const map = {
    'رياضيات': '📐', 'فيزياء': '⚛️', 'كيمياء': '🧪', 'أحياء': '🧬',
    'برمجة': '💻', 'قواعد بيانات': '🗄️', 'شبكات': '🌐', 'أمن': '🔒',
    'عربي': '📝', 'إنجليزي': '🌍', 'تاريخ': '🏛️', 'جغرافيا': '🗺️'
  };
  for (const [k, v] of Object.entries(map)) {
    if (name.includes(k)) return v;
  }
  return '📚';
}

// ──────────────────────────────────────────────────────────
// 📖 LECTURES MODAL
// ──────────────────────────────────────────────────────────
window.openLecturesModal = async function(subjectId, subjectName) {
  currentSubjectId = subjectId;
  document.getElementById('modal-subject-name').textContent = subjectName;
  const modal    = document.getElementById('lectures-modal');
  const loadEl   = document.getElementById('modal-loading');
  const listEl   = document.getElementById('lectures-list');
  loadEl.classList.remove('hidden');
  listEl.classList.add('hidden');
  modal.showModal();

  try {
    const snap = await getDocs(query(collection(db, 'subjects', subjectId, 'lectures'), orderBy('createdAt', 'asc')));
    const lectures = [];
    snap.forEach(d => lectures.push({ id: d.id, ...d.data() }));

    loadEl.classList.add('hidden');
    listEl.classList.remove('hidden');
    listEl.innerHTML = '';

    if (lectures.length === 0) {
      listEl.innerHTML = '<p class="text-center text-gray-500 py-8">لا توجد محاضرات بعد</p>';
      return;
    }

    lectures.forEach((lec, idx) => {
      const finished = (lec.finishedBy || []).includes(currentUser.uid);
      const count    = (lec.finishedBy || []).length;
      const isFirst  = lec.finishedBy?.[0] === currentUser.uid && count > 0;
      // Check if sorted — first timestamp = first finisher
      const firstFinisher = lec.firstFinisherId === currentUser.uid;

      const item = document.createElement('div');
      item.className = 'glass-card rounded-xl p-4 card-appear';
      item.style.animationDelay = (idx * 0.05) + 's';
      item.id = 'lec-item-' + lec.id;
      item.innerHTML = `
        <div class="flex items-start justify-between mb-3">
          <div class="flex-1">
            <h4 class="font-bold text-sm text-white leading-snug">
              ${escHtml(lec.name)}
              ${firstFinisher ? '<span class="text-yellow-400 mr-1" title="المبادر الأول">👑</span>' : ''}
            </h4>
          </div>
          ${finished ? '<span class="text-green-400 text-lg">✅</span>' : ''}
        </div>
        <div class="flex items-center justify-between gap-2 flex-wrap">
          <button
            onclick="openCompleters('${subjectId}','${lec.id}','${escAttr(lec.name)}')"
            class="text-xs text-cyan-400 hover:text-cyan-300 transition-colors underline decoration-dotted"
          >
            أنهى دراستها ${count} طالب
          </button>
          <div class="flex gap-2">
            ${!finished ? `<button onclick="markFinished('${subjectId}','${lec.id}')" class="btn-success px-3 py-1.5 rounded-lg text-xs font-bold text-white">أنهيت ✅</button>` : ''}
            <button onclick="openSessionModal('${subjectId}','${lec.id}','${escAttr(lec.name)}','${escAttr(subjectName)}')" class="btn-cyan px-3 py-1.5 rounded-lg text-xs font-bold text-white">سأدرسها 🕒</button>
          </div>
        </div>
      `;
      listEl.appendChild(item);
    });
  } catch (e) {
    console.error(e);
    toast('خطأ في تحميل المحاضرات', 'error');
    loadEl.classList.add('hidden');
  }
};

window.closeModal = function() {
  document.getElementById('lectures-modal').close();
};

// ──────────────────────────────────────────────────────────
// ✅ MARK FINISHED
// ──────────────────────────────────────────────────────────
window.markFinished = async function(subjectId, lectureId) {
  try {
    const lecRef = doc(db, 'subjects', subjectId, 'lectures', lectureId);
    const snap   = await getDoc(lecRef);
    if (!snap.exists()) return;
    const data   = snap.data();
    const already = (data.finishedBy || []).includes(currentUser.uid);
    if (already) { toast('أنهيت هذه المحاضرة مسبقاً', 'info'); return; }

    const isFirst = (data.finishedBy || []).length === 0;
    const batch   = writeBatch(db);

    // Update lecture
    const updateData = { finishedBy: arrayUnion(currentUser.uid) };
    if (isFirst) updateData.firstFinisherId = currentUser.uid;
    batch.update(lecRef, updateData);

    // Update user points
    const pointsToAdd = isFirst ? 15 : 10; // 10 base + 5 bonus for first
    const multiplier  = currentUser.streak >= 3 ? 2 : 1;
    const finalPoints = pointsToAdd * multiplier;
    const userRef     = doc(db, 'users', currentUser.uid);
    batch.update(userRef, { points: increment(finalPoints) });

    await batch.commit();

    // Update local state
    currentUser.points += finalPoints;
    currentUser.level   = Math.floor(currentUser.points / 100) + 1;
    await updateDoc(doc(db, 'users', currentUser.uid), { level: currentUser.level });

    updateNavbarUI();
    showXPFloat(finalPoints, isFirst);
    if (isFirst) {
      toast(`👑 أنت المبادر الأول! +${finalPoints} نقطة 🎉`, 'gold');
      spawnConfetti();
    } else {
      toast(`✅ أحسنت! +${finalPoints} نقطة${multiplier > 1 ? ' (مضاعفة 🔥)' : ''}`, 'success');
    }

    // Refresh the lecture item
    const item = document.getElementById('lec-item-' + lectureId);
    if (item) {
      const countSnap = await getDoc(lecRef);
      const newCount  = (countSnap.data().finishedBy || []).length;
      item.querySelector('.btn-success')?.remove();
      const cntBtn = item.querySelector('button[onclick^="openCompleters"]');
      if (cntBtn) cntBtn.textContent = `أنهى دراستها ${newCount} طالب`;
      const topDiv = item.querySelector('.flex.items-start');
      if (topDiv && !topDiv.querySelector('.text-green-400')) {
        const checkEl = document.createElement('span');
        checkEl.className = 'text-green-400 text-lg bounce-in';
        checkEl.textContent = '✅';
        topDiv.appendChild(checkEl);
      }
      if (isFirst) {
        const nameEl = item.querySelector('h4');
        if (nameEl && !nameEl.querySelector('.text-yellow-400')) {
          nameEl.innerHTML += ' <span class="text-yellow-400 bounce-in" title="المبادر الأول">👑</span>';
        }
      }
    }

    // Update streak
    await updateStreak();
    updateNavbarUI();

    // Check level up
    checkLevelUp();

  } catch (e) {
    console.error(e);
    toast('حدث خطأ، حاول مرة أخرى', 'error');
  }
};

function checkLevelUp() {
  const prevLevel = Math.floor((currentUser.points - 10) / 100) + 1;
  const newLevel  = Math.floor(currentUser.points / 100) + 1;
  if (newLevel > prevLevel) {
    toast(`⭐ ترقيت إلى المستوى ${newLevel}! مبروك!`, 'gold');
    spawnConfetti();
  }
}

// ──────────────────────────────────────────────────────────
// 👥 COMPLETERS MODAL
// ──────────────────────────────────────────────────────────
window.openCompleters = async function(subjectId, lectureId, lectureName) {
  const modal  = document.getElementById('completers-modal');
  const listEl = document.getElementById('completers-list');
  listEl.innerHTML = '<div class="flex justify-center py-4"><div class="spinner"></div></div>';
  modal.showModal();

  try {
    const lecRef = doc(db, 'subjects', subjectId, 'lectures', lectureId);
    const snap   = await getDoc(lecRef);
    const data   = snap.data();
    const ids    = data?.finishedBy || [];
    const firstId = data?.firstFinisherId;

    if (ids.length === 0) {
      listEl.innerHTML = '<p class="text-center text-gray-500 text-sm py-4">لم يُنهِها أحد بعد — كن الأول!</p>';
      return;
    }

    // Fetch user display names
    const users = await Promise.all(ids.map(uid => getDoc(doc(db, 'users', uid))));
    listEl.innerHTML = '';
    users.forEach(u => {
      if (!u.exists()) return;
      const d    = u.data();
      const isF  = u.id === firstId;
      const isMe = u.id === currentUser.uid;
      const el   = document.createElement('div');
      el.className = 'flex items-center gap-3 glass-card rounded-xl px-4 py-2.5';
      el.innerHTML = `
        <div class="w-8 h-8 rounded-full neon-badge flex items-center justify-center text-sm font-black">
          ${d.displayName?.charAt(0)?.toUpperCase() || '?'}
        </div>
        <span class="text-sm ${isMe ? 'text-purple-300 font-bold' : 'text-gray-200'} flex-1">
          ${escHtml(d.displayName)}${isMe ? ' (أنت)' : ''}
        </span>
        ${isF ? '<span class="text-yellow-400 text-base bounce-in" title="المبادر الأول">👑</span>' : ''}
      `;
      listEl.appendChild(el);
    });
  } catch (e) {
    console.error(e);
    listEl.innerHTML = '<p class="text-center text-red-400 text-sm">خطأ في التحميل</p>';
  }
};

window.closeCompletersModal = function() {
  document.getElementById('completers-modal').close();
};

// ──────────────────────────────────────────────────────────
// 🕒 SESSION MODAL (RADAR)
// ──────────────────────────────────────────────────────────
window.openSessionModal = function(subjectId, lectureId, lectureName, subjectName) {
  currentSubjectId   = subjectId;
  currentLectureId   = lectureId;
  currentLectureName = lectureName;
  document.getElementById('session-lecture-name').textContent = '📝 ' + lectureName;
  document.getElementById('session-modal').showModal();

  document.getElementById('start-session-btn').onclick = async () => {
    const mins = parseInt(document.getElementById('session-duration').value) || 30;
    await startStudySession(subjectId, subjectName, lectureId, lectureName, mins);
    document.getElementById('session-modal').close();
  };
};

window.closeSessionModal = function() {
  document.getElementById('session-modal').close();
};

async function startStudySession(subjectId, subjectName, lectureId, lectureName, mins) {
  try {
    const endsAt = new Date(Date.now() + mins * 60 * 1000);
    const radarRef = doc(db, 'radar', currentUser.uid);
    await setDoc(radarRef, {
      uid: currentUser.uid,
      displayName: currentUser.displayName,
      subjectId, subjectName, lectureId, lectureName,
      isStudying: true,
      endsAt,
      startedAt: serverTimestamp()
    });
    toast(`🚀 جلسة دراسة ${mins} دقيقة بدأت!`, 'success');
    showSection('radar-section');
  } catch (e) {
    console.error(e);
    toast('خطأ في تفعيل الجلسة', 'error');
  }
}

// ──────────────────────────────────────────────────────────
// 🏆 LEADERBOARD
// ──────────────────────────────────────────────────────────
async function loadLeaderboard() {
  const loadEl = document.getElementById('leaderboard-loading');
  const listEl = document.getElementById('leaderboard-list');
  loadEl.classList.remove('hidden');
  listEl.classList.add('hidden');

  try {
    const q    = query(collection(db, 'users'), orderBy('points', 'desc'));
    const snap = await getDocs(q);
    const users = [];
    snap.forEach(d => users.push({ id: d.id, ...d.data() }));

    loadEl.classList.add('hidden');
    listEl.classList.remove('hidden');
    listEl.innerHTML = '';

    users.slice(0, 20).forEach((u, i) => {
      const rank   = i + 1;
      const isMe   = u.id === currentUser.uid;
      const rankIcon = rank === 1 ? '🥇' : rank === 2 ? '🥈' : rank === 3 ? '🥉' : `#${rank}`;
      const level  = Math.floor((u.points || 0) / 100) + 1;
      const pctInLevel = ((u.points || 0) % 100);
      const title  = getTitle(u.points || 0);

      const el = document.createElement('div');
      el.className = `glass-card rounded-2xl p-4 card-appear ${isMe ? 'border border-purple-500/40' : ''}`;
      el.style.animationDelay = (i * 0.04) + 's';
      el.innerHTML = `
        <div class="flex items-center gap-4">
          <div class="text-2xl w-10 text-center">${rankIcon}</div>
          <div class="w-10 h-10 rounded-full neon-badge flex items-center justify-center font-black text-base shrink-0">
            ${(u.displayName || '?').charAt(0).toUpperCase()}
          </div>
          <div class="flex-1 min-w-0">
            <div class="flex items-center gap-2 flex-wrap">
              <span class="font-bold text-sm ${isMe ? 'text-purple-300' : 'text-white'} truncate">
                ${escHtml(u.displayName || u.username)}${isMe ? ' (أنت)' : ''}
              </span>
              <span class="text-xs px-2 py-0.5 rounded-full glass text-gray-300">${title}</span>
              ${(u.streak || 0) >= 3 ? `<span class="text-xs fire">🔥${u.streak}</span>` : ''}
            </div>
            <div class="flex items-center gap-2 mt-1.5">
              <div class="flex-1 bg-white/5 rounded-full h-1.5">
                <div class="progress-bar-inner h-1.5" style="width:${pctInLevel}%"></div>
              </div>
              <span class="text-xs text-gray-400 shrink-0">Lv.${level}</span>
            </div>
          </div>
          <div class="text-right shrink-0">
            <div class="text-base font-black text-amber-400">${(u.points || 0).toLocaleString()}</div>
            <div class="text-xs text-gray-500">نقطة</div>
          </div>
        </div>
      `;
      listEl.appendChild(el);
    });
  } catch (e) {
    console.error(e);
    toast('خطأ في تحميل المتصدرين', 'error');
    loadEl.classList.add('hidden');
  }
}

function getTitle(points) {
  if (points >= 1000) return '💎 أسطورة الكلية';
  if (points >= 500)  return '🥇 نجم الدفعة';
  if (points >= 200)  return '🥈 طالب مجتهد';
  if (points >= 50)   return '🥉 باحث مبتدئ';
  return '📖 طالب جديد';
}

// ──────────────────────────────────────────────────────────
// 🎉 UI EFFECTS
// ──────────────────────────────────────────────────────────
function showXPFloat(pts, isFirst) {
  const el = document.createElement('div');
  el.className = 'xp-float fixed text-xl font-black pointer-events-none z-50';
  el.style.cssText = `top: 80px; right: 20px; color: ${isFirst ? '#f59e0b' : '#a78bfa'};
    text-shadow: 0 0 10px ${isFirst ? '#f59e0b' : '#7c3aed'};`;
  el.textContent = `+${pts} ${isFirst ? '👑' : '💎'}`;
  document.body.appendChild(el);
  setTimeout(() => el.remove(), 1500);
}

function spawnConfetti() {
  const colors = ['#7c3aed','#06b6d4','#f59e0b','#ec4899','#22c55e'];
  for (let i = 0; i < 30; i++) {
    setTimeout(() => {
      const el = document.createElement('div');
      el.className = 'confetti-piece';
      el.style.cssText = `
        left: ${Math.random() * 100}vw;
        top: 0;
        background: ${colors[Math.floor(Math.random() * colors.length)]};
        animation-duration: ${1.5 + Math.random()}s;
        animation-delay: ${Math.random() * 0.5}s;
      `;
      document.body.appendChild(el);
      setTimeout(() => el.remove(), 3000);
    }, i * 30);
  }
}

// ──────────────────────────────────────────────────────────
// 🔔 TOAST
// ──────────────────────────────────────────────────────────
window.toast = function(msg, type = 'info') {
  const colors = {
    success: 'rgba(5,150,105,0.9)',
    error:   'rgba(220,38,38,0.9)',
    info:    'rgba(59,130,246,0.9)',
    gold:    'rgba(217,119,6,0.9)'
  };
  const el = document.createElement('div');
  el.className = 'toast glass rounded-xl px-4 py-3 text-sm text-white max-w-xs shadow-2xl';
  el.style.borderColor = colors[type] || colors.info;
  el.style.borderWidth = '1px';
  el.style.background  = colors[type] || colors.info;
  el.textContent = msg;
  document.getElementById('toast-container').appendChild(el);
  setTimeout(() => el.remove(), 3100);
};

// ──────────────────────────────────────────────────────────
// 🔒 HELPERS
// ──────────────────────────────────────────────────────────
function escHtml(str) {
  return String(str || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function escAttr(str) {
  return String(str || '').replace(/'/g,"\\'");
}

// Auto-logout when radar session ends
window.addEventListener('beforeunload', () => {
  if (currentUser) {
    const radarRef = doc(db, 'radar', currentUser.uid);
    updateDoc(radarRef, { isStudying: false }).catch(() => {});
  }
});
