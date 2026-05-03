// ============================================================
// app.js – StudyPulse (النسخة النهائية المتوافقة مع البوت)
// ============================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";
import {
  getFirestore, collection, doc, getDoc, getDocs, setDoc, updateDoc,
  onSnapshot, arrayUnion, serverTimestamp, query, where
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

// إعدادات Firebase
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

let currentUser = null;

// 🔐 نظام تسجيل الدخول
window.handleLogin = async function() {
  const username = document.getElementById('login-username').value.trim();
  const password = document.getElementById('login-password').value;
  const isRegister = document.getElementById('login-btn').textContent === 'إنشاء حساب';

  if (!username || !password) { alert('يرجى ملء البيانات'); return; }

  try {
    const userRef = doc(db, 'users', username);
    const snap = await getDoc(userRef);

    if (isRegister) {
      if (snap.exists()) { alert('المستخدم موجود مسبقاً'); return; }
      const displayName = document.getElementById('login-displayname').value.trim() || username;
      await setDoc(userRef, { username, password, displayName, points: 0, level: 1, streak: 0, lastStudyDate: '' });
      currentUser = { uid: username, displayName, points: 0, level: 1, streak: 0 };
    } else {
      if (!snap.exists() || snap.data().password !== password) { alert('خطأ في البيانات'); return; }
      currentUser = { uid: username, ...snap.data() };
    }
    initApp();
  } catch (e) { console.error(e); alert('فشل الاتصال'); }
};

function initApp() {
  document.getElementById('login-screen').style.display = 'none';
  document.getElementById('app').classList.remove('hidden');
  updateNavbarUI();
  listenSubjects();
  showSection('subjects-section');
}

function updateNavbarUI() {
  document.getElementById('navbar-username').textContent = currentUser.displayName;
  document.getElementById('user-points').textContent     = currentUser.points;
  document.getElementById('user-level').textContent      = currentUser.level;
}

// 📚 عرض المواد (تم تعديل المسميات لتتوافق مع البوت)
function listenSubjects() {
  const q = query(collection(db, 'subjects')); 
  onSnapshot(q, async (snap) => {
    const grid = document.getElementById('subjects-grid');
    const emptyEl = document.getElementById('subjects-empty');
    if (document.getElementById('subjects-loading-badge')) 
        document.getElementById('subjects-loading-badge').classList.add('hidden');
    
    grid.innerHTML = '';
    if (snap.empty) { emptyEl.classList.remove('hidden'); return; }
    emptyEl.classList.add('hidden');

    for (const d of snap.docs) {
      const data = d.data();
      // الربط مع مسميات البوت (subject_name) أو مسميات الموقع (name)
      const subjName = data.subject_name || data.name || "مادة غير مسمى";
      const subjId = d.id;

      const lecSnap = await getDocs(collection(db, 'subjects', subjId, 'lectures'));
      const total = lecSnap.size;
      const completed = lecSnap.docs.filter(l => (l.data().finishedBy || []).includes(currentUser.uid)).length;
      const pct = total > 0 ? Math.round((completed / total) * 100) : 0;

      const card = document.createElement('div');
      card.className = 'glass-card rounded-2xl p-5 cursor-pointer card-appear';
      card.innerHTML = `
        <div class="flex items-start justify-between mb-3">
          <div>
            <h3 class="font-black text-base text-white leading-tight">${subjName}</h3>
            <p class="text-xs text-gray-400 mt-1">${total} محاضرة</p>
          </div>
          <div class="text-2xl">📚</div>
        </div>
        <div class="w-full bg-white/5 rounded-full h-2">
          <div class="progress-bar-inner h-2" style="width:${pct}%"></div>
        </div>
      `;
      card.onclick = () => openLecturesModal(subjId, subjName);
      grid.appendChild(card);
    }
  });
}

// 📖 عرض المحاضرات (تم تعديل المسميات لتتوافق مع البوت)
window.openLecturesModal = async function(subjectId, subjectName) {
  document.getElementById('modal-subject-name').textContent = subjectName;
  const modal = document.getElementById('lectures-modal');
  const listEl = document.getElementById('lectures-list');
  const loadEl = document.getElementById('modal-loading');
  
  modal.showModal();
  if (loadEl) loadEl.classList.remove('hidden');
  listEl.innerHTML = '';

  try {
    const snap = await getDocs(collection(db, 'subjects', subjectId, 'lectures'));
    if (loadEl) loadEl.classList.add('hidden');

    if (snap.empty) {
      listEl.innerHTML = '<p class="text-center text-gray-500 py-8">لا توجد محاضرات حالياً</p>';
      return;
    }

    snap.forEach(docSnap => {
      const lecData = docSnap.data();
      // الربط مع مسمى البوت (lec_name) أو الموقع (name)
      const lecName = lecData.lec_name || lecData.name || "محاضرة غير مسمى";
      const finished = (lecData.finishedBy || []).includes(currentUser.uid);
      
      const item = document.createElement('div');
      item.className = 'glass-card rounded-xl p-4 mb-3 flex justify-between items-center';
      item.innerHTML = `
        <div>
          <h4 class="font-bold text-white text-sm">${lecName}</h4>
          <span class="text-xs text-gray-400">أنهى دراستها ${(lecData.finishedBy || []).length} طالب</span>
        </div>
        <div>
          ${!finished ? `<button onclick="markFinished('${subjectId}','${docSnap.id}')" class="bg-purple-600 px-3 py-1.5 rounded-lg text-xs text-white font-bold">أنهيت ✅</button>` : '<span class="text-green-400 font-bold">مكتمل ✅</span>'}
        </div>
      `;
      listEl.appendChild(item);
    });
  } catch (e) {
    console.error(e);
    listEl.innerHTML = '<p class="text-center text-red-400">خطأ في تحميل البيانات</p>';
  }
};

// ✅ تسجيل إنهاء المحاضرة
window.markFinished = async function(subjectId, lectureId) {
  try {
    const lecRef = doc(db, 'subjects', subjectId, 'lectures', lectureId);
    await updateDoc(lecRef, { finishedBy: arrayUnion(currentUser.uid) });
    
    // تحديث النقاط (بشكل مبسط)
    const userRef = doc(db, 'users', currentUser.uid);
    await updateDoc(userRef, { points: (currentUser.points || 0) + 10 });
    currentUser.points += 10;
    
    updateNavbarUI();
    alert('🎉 أحسنت! حصلت على 10 نقاط');
    document.getElementById('lectures-modal').close();
  } catch (e) { console.error(e); alert('حدث خطأ أثناء التحديث'); }
};

window.showSection = function(id) {
  ['radar-section', 'subjects-section', 'leaderboard-section'].forEach(s => {
    const el = document.getElementById(s);
    if(el) el.classList.add('hidden');
  });
  document.getElementById(id).classList.remove('hidden');
};

window.closeModal = () => document.getElementById('lectures-modal').close();
window.toggleRegister = () => {
    const btn = document.getElementById('login-btn');
    const nameField = document.getElementById('login-name-field');
    if (btn.textContent === 'تسجيل الدخول') {
        btn.textContent = 'إنشاء حساب';
        nameField.classList.remove('hidden');
    } else {
        btn.textContent = 'تسجيل الدخول';
        nameField.classList.add('hidden');
    }
};
