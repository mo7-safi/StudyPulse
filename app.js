// ============================================================
// app.js – StudyPulse (نسخة متوافقة مع البوت)
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc,
  onSnapshot, arrayUnion, arrayRemove, serverTimestamp, query, orderBy,
  increment, where, writeBatch
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// إعدادات Firebase (تأكد أنها مطابقة لمشروعك)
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

// المتغيرات العامة
let currentUser   = null;
let activeTimers  = {};
let radarUnsub    = null;
let subjectsUnsub = null;
let currentSubjectId   = null;

// 🔐 نظام تسجيل الدخول (مبسط للمتصفح)
window.toggleRegister = function() {
  const isRegisterMode = document.getElementById('login-btn').textContent === 'إنشاء حساب';
  const nameField = document.getElementById('login-name-field');
  const btn       = document.getElementById('login-btn');
  const toggle    = document.getElementById('toggle-register');
  
  if (!isRegisterMode) {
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
  const isRegister = document.getElementById('login-btn').textContent === 'إنشاء حساب';

  if (!username || !password) { toast('يرجى ملء البيانات', 'error'); return; }

  try {
    const userRef = doc(db, 'users', username);
    const snap = await getDoc(userRef);

    if (isRegister) {
      if (snap.exists()) { toast('المستخدم موجود مسبقاً', 'error'); return; }
      const displayName = document.getElementById('login-displayname').value.trim() || username;
      await setDoc(userRef, { username, password, displayName, points: 0, level: 1, streak: 0, lastStudyDate: '' });
      currentUser = { uid: username, displayName, points: 0, level: 1, streak: 0 };
    } else {
      if (!snap.exists() || snap.data().password !== password) { toast('خطأ في البيانات', 'error'); return; }
      const data = snap.data();
      currentUser = { uid: username, ...data };
    }
    initApp();
  } catch (e) { console.error(e); toast('فشل الاتصال', 'error'); }
};

function initApp() {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app').classList.remove('hidden');
  updateNavbarUI();
  listenSubjects();
  listenRadar();
  showSection('subjects-section');
}

function updateNavbarUI() {
  document.getElementById('navbar-username').textContent = currentUser.displayName;
  document.getElementById('user-points').textContent     = currentUser.points;
  document.getElementById('user-level').textContent      = currentUser.level;
  document.getElementById('streak-count').textContent    = currentUser.streak || 0;
}

// 📚 جلب المواد من Firestore (معدل ليعمل مع إضافات البوت)
function listenSubjects() {
  // أزلنا الترتيب الزمني الإجباري مؤقتاً لضمان ظهور المواد حتى لو لم يضف البوت حقل createdAt
  const q = query(collection(db, 'subjects')); 
  subjectsUnsub = onSnapshot(q, async (snap) => {
    const grid = document.getElementById('subjects-grid');
    const emptyEl = document.getElementById('subjects-empty');
    const loadingBadge = document.getElementById('subjects-loading-badge');
    
    if (loadingBadge) loadingBadge.classList.add('hidden');
    grid.innerHTML = '';

    if (snap.empty) {
      emptyEl.classList.remove('hidden');
      return;
    }

    emptyEl.classList.add('hidden');
    
    for (const d of snap.docs) {
      const subj = { id: d.id, ...d.data() };
      
      // جلب المحاضرات لحساب الإنجاز
      const lecSnap = await getDocs(collection(db, 'subjects', subj.id, 'lectures'));
      const total = lecSnap.size;
      const completed = lecSnap.docs.filter(l => (l.data().finishedBy || []).includes(currentUser.uid)).length;
      const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

      const card = document.createElement('div');
      card.className = 'glass-card rounded-2xl p-5 cursor-pointer card-appear';
      card.innerHTML = `
        <div class="flex items-start justify-between mb-3">
          <div>
            <h3 class="font-black text-base text-white leading-tight">${subj.name}</h3>
            <p class="text-xs text-gray-400 mt-1">${total} محاضرة</p>
          </div>
          <div class="text-2xl">📚</div>
        </div>
        <div class="w-full bg-white/5 rounded-full h-2">
          <div class="progress-bar-inner h-2" style="width:${pct}%"></div>
        </div>
      `;
      card.onclick = () => openLecturesModal(subj.id, subj.name);
      grid.appendChild(card);
    }
  });
}

// 📖 عرض المحاضرات
window.openLecturesModal = async function(subjectId, subjectName) {
  currentSubjectId = subjectId;
  document.getElementById('modal-subject-name').textContent = subjectName;
  const modal = document.getElementById('lectures-modal');
  const listEl = document.getElementById('lectures-list');
  
  modal.showModal();
  listEl.innerHTML = '<p class="text-center text-gray-400">جاري التحميل...</p>';

  const snap = await getDocs(collection(db, 'subjects', subjectId, 'lectures'));
  listEl.innerHTML = '';

  if (snap.empty) {
    listEl.innerHTML = '<p class="text-center text-gray-500 py-8">لا توجد محاضرات لهذه المادة</p>';
    return;
  }

  snap.forEach(docSnap => {
    const lec = { id: docSnap.id, ...docSnap.data() };
    const finished = (lec.finishedBy || []).includes(currentUser.uid);
    
    const item = document.createElement('div');
    item.className = 'glass-card rounded-xl p-4 mb-2 flex justify-between items-center';
    item.innerHTML = `
      <div>
        <h4 class="font-bold text-white">${lec.name}</h4>
        <span class="text-xs text-gray-400">أنهى دراستها ${(lec.finishedBy || []).length} طالب</span>
      </div>
      <div class="flex gap-2">
        ${!finished ? `<button onclick="markFinished('${subjectId}','${lec.id}')" class="bg-green-600 px-3 py-1 rounded text-xs text-white">أنهيت ✅</button>` : '<span class="text-green-400">✅</span>'}
      </div>
    `;
    listEl.appendChild(item);
  });
};

// الدوال المساعدة للواجهة
window.showSection = function(id) {
  ['radar-section', 'subjects-section', 'leaderboard-section'].forEach(s => document.getElementById(s).classList.add('hidden'));
  document.getElementById(id).classList.remove('hidden');
};

window.closeModal = () => document.getElementById('lectures-modal').close();

window.toast = function(msg, type = 'info') {
  alert(msg); // يمكنك استبدالها بنظام التوست الخاص بك
};

// دالة تحديث حالة الدراسة (للرادار)
function listenRadar() {
  const q = query(collection(db, 'radar'), where('isStudying', '==', true));
  onSnapshot(q, snap => {
    const countEl = document.getElementById('active-count');
    if(countEl) countEl.textContent = snap.size + ' طالب نشط';
  });
}
