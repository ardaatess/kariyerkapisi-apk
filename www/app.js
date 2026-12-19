"use strict";

firebase.initializeApp(window.FIREBASE_CONFIG);
const auth = firebase.auth();
const db = firebase.firestore();

function sanitizeText(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .trim();
}

function safeHttpsUrl(url) {
  const val = String(url || "").trim();
  return /^https:\/\/.+/i.test(val) ? val : "";
}

function isSafeMediaUrl(url) {
  const val = String(url || "").trim();
  if (/^https:\/\/.+/i.test(val)) return val;
  if (/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(val)) return val;
  return "";
}

function isSafeDownloadUrl(url) {
  const val = String(url || "").trim();
  if (/^https:\/\/.+/i.test(val)) return val;
  if (/^data:(application\/pdf|application\/msword|application\/vnd\.openxmlformats-officedocument\.wordprocessingml\.document|text\/plain);base64,[A-Za-z0-9+/=]+$/i.test(val)) {
    return val;
  }
  return "";
}

function compressImageFile(file, maxSize = 320, quality = 0.72) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Fotoğraf okunamadı."));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("Geçersiz görsel dosyası."));
      img.onload = () => {
        const ratio = Math.min(maxSize / img.width, maxSize / img.height, 1);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(img.width * ratio));
        canvas.height = Math.max(1, Math.round(img.height * ratio));
        const ctx = canvas.getContext("2d");
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

function readSmallCvFile(file, maxBytes = 600 * 1024) {
  return new Promise((resolve, reject) => {
    if (file.size > maxBytes) {
      reject(new Error("CV dosyası 600 KB'dan büyük; Drive/URL bağlantısı kullanın."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("CV dosyası okunamadı."));
    reader.onload = () => resolve({
      dataUrl: reader.result,
      name: sanitizeText(file.name),
      sizeKb: Math.max(1, Math.round(file.size / 1024))
    });
    reader.readAsDataURL(file);
  });
}

let currentUser = null;
let currentProfile = null;
let allJobs = [];
let myFavorites = new Set();
let myApplicationsByJob = new Map();
let activeJobForModal = null;

const el = {
  headerSubtitle: document.getElementById("headerSubtitle"),
  logoutBtn: document.getElementById("logoutBtn"),
  heroBanner: document.getElementById("heroBanner"),
  authSection: document.getElementById("authSection"),
  appSection: document.getElementById("appSection"),
  bottomNav: document.getElementById("bottomNav"),
  authMessage: document.getElementById("authMessage"),
  appMessage: document.getElementById("appMessage"),
  tabLogin: document.getElementById("tabLogin"),
  tabRegister: document.getElementById("tabRegister"),
  loginForm: document.getElementById("loginForm"),
  registerForm: document.getElementById("registerForm"),
  forgotPasswordBtn: document.getElementById("forgotPasswordBtn"),
  jobCountBadge: document.getElementById("jobCountBadge"),
  searchTitle: document.getElementById("searchTitle"),
  filterCity: document.getElementById("filterCity"),
  filterCategory: document.getElementById("filterCategory"),
  filterWorkType: document.getElementById("filterWorkType"),
  jobsList: document.getElementById("jobsList"),
  myApplicationsList: document.getElementById("myApplicationsList"),
  favoritesList: document.getElementById("favoritesList"),
  jobForm: document.getElementById("jobForm"),
  jobFormTitle: document.getElementById("jobFormTitle"),
  editingJobId: document.getElementById("editingJobId"),
  cancelEditJobBtn: document.getElementById("cancelEditJobBtn"),
  myJobsList: document.getElementById("myJobsList"),
  jobApplicationsCard: document.getElementById("jobApplicationsCard"),
  jobApplicationsTitle: document.getElementById("jobApplicationsTitle"),
  jobApplicationsList: document.getElementById("jobApplicationsList"),
  profileForm: document.getElementById("profileForm"),
  profileAvatarPreview: document.getElementById("profileAvatarPreview"),
  profileAvatarFallback: document.getElementById("profileAvatarFallback"),
  profileDisplayName: document.getElementById("profileDisplayName"),
  profileRoleLabel: document.getElementById("profileRoleLabel"),
  profileCvLinkWrap: document.getElementById("profileCvLinkWrap"),
  profileCvLink: document.getElementById("profileCvLink"),
  profileCvMeta: document.getElementById("profileCvMeta"),
  jobModal: document.getElementById("jobModal"),
  closeModalBtn: document.getElementById("closeModalBtn"),
  modalTitle: document.getElementById("modalTitle"),
  modalBody: document.getElementById("modalBody"),
  applyForm: document.getElementById("applyForm"),
  applyPhone: document.getElementById("applyPhone"),
  applyCvUrl: document.getElementById("applyCvUrl"),
  applyCoverLetter: document.getElementById("applyCoverLetter")
};

function setMsg(target, text, type = "") {
  target.textContent = text;
  target.className = `message ${type}`.trim();
}

function showView(viewId) {
  document.querySelectorAll(".view").forEach((v) => v.classList.add("hidden"));
  document.getElementById(viewId).classList.remove("hidden");
  document.querySelectorAll(".bottom-nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.view === viewId);
  });
}

function buildNav(role) {
  const items = role === "employer"
    ? [
        { id: "jobFormView", label: "İlan Ver" },
        { id: "myJobsView", label: "İlanlarım" },
        { id: "profileView", label: "Profil" }
      ]
    : [
        { id: "jobsView", label: "İlanlar" },
        { id: "applicationsView", label: "Başvurularım" },
        { id: "favoritesView", label: "Favoriler" },
        { id: "profileView", label: "Profil" }
      ];

  el.bottomNav.innerHTML = "";
  items.forEach((item, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `bottom-nav-btn ${idx === 0 ? "active" : ""}`;
    btn.dataset.view = item.id;
    btn.textContent = item.label;
    btn.addEventListener("click", () => showView(item.id));
    el.bottomNav.appendChild(btn);
  });
  showView(items[0].id);
}

function renderProfileHeader() {
  const name = currentProfile?.fullName || currentUser?.email || "Kullanıcı";
  el.profileDisplayName.textContent = name;
  el.profileRoleLabel.textContent = currentProfile?.role === "employer" ? "İşveren Hesabı" : "İş Arayan Hesabı";
  el.profileAvatarFallback.textContent = name.trim().charAt(0).toUpperCase() || "K";

  const photo = isSafeMediaUrl(currentProfile?.photoUrl);
  if (photo) {
    el.profileAvatarPreview.src = photo;
    el.profileAvatarPreview.classList.remove("hidden");
    el.profileAvatarFallback.classList.add("hidden");
    el.profileAvatarPreview.onerror = () => {
      el.profileAvatarPreview.classList.add("hidden");
      el.profileAvatarFallback.classList.remove("hidden");
    };
  } else {
    el.profileAvatarPreview.classList.add("hidden");
    el.profileAvatarFallback.classList.remove("hidden");
  }

  const cv = isSafeDownloadUrl(currentProfile?.cvUrl);
  if (cv) {
    el.profileCvLink.href = cv;
    el.profileCvMeta.textContent = currentProfile?.cvName || "";
    el.profileCvLinkWrap.classList.remove("hidden");
  } else {
    el.profileCvLinkWrap.classList.add("hidden");
    el.profileCvMeta.textContent = "";
  }
}

el.tabLogin.addEventListener("click", () => {
  el.tabLogin.classList.add("active");
  el.tabRegister.classList.remove("active");
  el.loginForm.classList.remove("hidden");
  el.registerForm.classList.add("hidden");
  setMsg(el.authMessage, "");
});

el.tabRegister.addEventListener("click", () => {
  el.tabRegister.classList.add("active");
  el.tabLogin.classList.remove("active");
  el.registerForm.classList.remove("hidden");
  el.loginForm.classList.add("hidden");
  setMsg(el.authMessage, "");
});

el.registerForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const role = document.getElementById("registerRole").value === "employer" ? "employer" : "seeker";
  const fullName = sanitizeText(document.getElementById("registerName").value);
  const phone = sanitizeText(document.getElementById("registerPhone").value);
  const city = sanitizeText(document.getElementById("registerCity").value);
  const email = document.getElementById("registerEmail").value.trim();
  const password = document.getElementById("registerPassword").value;

  try {
    const cred = await auth.createUserWithEmailAndPassword(email, password);
    await db.collection("users").doc(cred.user.uid).set({
      uid: cred.user.uid,
      role,
      fullName,
      phone,
      city,
      email,
      photoUrl: "",
      cvUrl: "",
      cvName: "",
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    setMsg(el.authMessage, "Kayıt başarılı!", "ok");
  } catch (err) {
    setMsg(el.authMessage, "Kayıt hatası: " + sanitizeText(err.message), "error");
  }
});

el.loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  try {
    await auth.signInWithEmailAndPassword(
      document.getElementById("loginEmail").value.trim(),
      document.getElementById("loginPassword").value
    );
  } catch (err) {
    setMsg(el.authMessage, "Giriş hatası: " + sanitizeText(err.message), "error");
  }
});

el.forgotPasswordBtn.addEventListener("click", async () => {
  const email = document.getElementById("loginEmail").value.trim();
  if (!email) return setMsg(el.authMessage, "Önce e-posta adresini yazın.", "error");
  try {
    await auth.sendPasswordResetEmail(email);
    setMsg(el.authMessage, "Sıfırlama bağlantısı gönderildi.", "ok");
  } catch (err) {
    setMsg(el.authMessage, sanitizeText(err.message), "error");
  }
});

el.logoutBtn.addEventListener("click", () => auth.signOut());

el.profileForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser) return;

  const fullName = sanitizeText(document.getElementById("profileName").value);
  const phone = sanitizeText(document.getElementById("profilePhone").value);
  const city = sanitizeText(document.getElementById("profileCity").value);

  const photoFile = document.getElementById("profilePhotoFile").files[0];
  const cvFile = document.getElementById("profileCvFile").files[0];

  const typedPhotoUrl = isSafeMediaUrl(document.getElementById("profilePhotoUrl").value);
  const typedCvUrl = isSafeDownloadUrl(document.getElementById("profileCvUrl").value);

  let photoUrl = typedPhotoUrl || isSafeMediaUrl(currentProfile?.photoUrl);
  let cvUrl = typedCvUrl || isSafeDownloadUrl(currentProfile?.cvUrl);
  let cvName = typedCvUrl ? "Bağlantı" : (currentProfile?.cvName || "");

  try {
    if (photoFile) {
      photoUrl = await compressImageFile(photoFile);
    }
    if (cvFile) {
      const cvData = await readSmallCvFile(cvFile);
      cvUrl = cvData.dataUrl;
      cvName = `${cvData.name} (${cvData.sizeKb} KB)`;
    }

    await db.collection("users").doc(currentUser.uid).update({
      fullName,
      phone,
      city,
      photoUrl,
      cvUrl,
      cvName
    });

    currentProfile = { ...currentProfile, fullName, phone, city, photoUrl, cvUrl, cvName };
    document.getElementById("profilePhotoUrl").value = safeHttpsUrl(photoUrl);
    document.getElementById("profileCvUrl").value = safeHttpsUrl(cvUrl);
    document.getElementById("profilePhotoFile").value = "";
    document.getElementById("profileCvFile").value = "";

    el.headerSubtitle.textContent = `${fullName} • ${currentProfile.role === "employer" ? "İşveren" : "İş Arayan"}`;
    renderProfileHeader();
    setMsg(el.appMessage, "Profil, fotoğraf ve CV güncellendi.", "ok");
  } catch (err) {
    setMsg(el.appMessage, sanitizeText(err.message), "error");
  }
});

function createJobCard(job, isEmployerView = false) {
  const card = document.createElement("article");
  card.className = "card stack";

  const coverUrl = safeHttpsUrl(job.imageUrl);
  if (coverUrl) {
    const cover = document.createElement("img");
    cover.src = coverUrl;
    cover.alt = job.title || "İlan görseli";
    cover.className = "job-cover";
    cover.loading = "lazy";
    cover.onerror = () => cover.remove();
    card.appendChild(cover);
  }

  const header = document.createElement("div");
  header.className = "job-card-header";

  const logoUrl = safeHttpsUrl(job.logoUrl);
  if (logoUrl) {
    const img = document.createElement("img");
    img.src = logoUrl;
    img.alt = job.company || "Logo";
    img.className = "job-logo";
    img.loading = "lazy";
    img.onerror = () => {
      const fb = document.createElement("div");
      fb.className = "job-logo-fallback";
      fb.textContent = (job.company || job.title || "İ").trim().charAt(0).toUpperCase();
      img.replaceWith(fb);
    };
    header.appendChild(img);
  } else {
    const fb = document.createElement("div");
    fb.className = "job-logo-fallback";
    fb.textContent = (job.company || job.title || "İ").trim().charAt(0).toUpperCase();
    header.appendChild(fb);
  }

  const titleWrap = document.createElement("div");
  titleWrap.className = "job-title-wrap";
  const title = document.createElement("h3");
  title.textContent = job.title || "";
  const sub = document.createElement("small");
  sub.textContent = job.company || "";
  titleWrap.append(title, sub);
  header.appendChild(titleWrap);

  const meta = document.createElement("div");
  meta.className = "row-gap";
  [job.city, job.category, job.workType, isEmployerView ? job.status : ""].filter(Boolean).forEach((t) => {
    const span = document.createElement("span");
    span.className = "tag";
    span.textContent = t;
    meta.appendChild(span);
  });

  const info = document.createElement("p");
  info.className = "muted";
  info.style.margin = "0";
  info.textContent = `${job.salary ? "Maaş: " + job.salary + " • " : ""}Son başvuru: ${job.deadline || "-"}`;

  const actions = document.createElement("div");
  actions.className = "row-gap";

  if (!isEmployerView) {
    const detailBtn = document.createElement("button");
    detailBtn.type = "button";
    detailBtn.className = "btn btn-primary";
    detailBtn.textContent = "Detay / Başvur";
    detailBtn.addEventListener("click", () => openJobModal(job));
    actions.appendChild(detailBtn);

    const favBtn = document.createElement("button");
    favBtn.type = "button";
    favBtn.className = "btn btn-outline";
    favBtn.textContent = myFavorites.has(job.id) ? "Favoride ★" : "Favori ☆";
    favBtn.addEventListener("click", () => toggleFavorite(job.id));
    actions.appendChild(favBtn);
  } else {
    const editBtn = document.createElement("button");
    editBtn.type = "button";
    editBtn.className = "btn btn-outline btn-sm";
    editBtn.textContent = "Düzenle";
    editBtn.addEventListener("click", () => startEditJob(job));

    const togglePubBtn = document.createElement("button");
    togglePubBtn.type = "button";
    togglePubBtn.className = "btn btn-outline btn-sm";
    togglePubBtn.textContent = job.status === "published" ? "Yayından Kaldır" : "Yayına Al";
    togglePubBtn.addEventListener("click", () => togglePublish(job));

    const appsBtn = document.createElement("button");
    appsBtn.type = "button";
    appsBtn.className = "btn btn-primary btn-sm";
    appsBtn.textContent = "Başvurular";
    appsBtn.addEventListener("click", () => loadJobApplications(job));

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "btn btn-danger btn-sm";
    delBtn.textContent = "Sil";
    delBtn.addEventListener("click", () => deleteJob(job.id));

    actions.append(editBtn, togglePubBtn, appsBtn, delBtn);
  }

  card.append(header, meta, info, actions);
  return card;
}

function renderFilteredJobs() {
  const qTitle = el.searchTitle.value.trim().toLowerCase();
  const qCity = el.filterCity.value.trim().toLowerCase();
  const qCat = el.filterCategory.value.trim().toLowerCase();
  const qWork = el.filterWorkType.value;

  const filtered = allJobs.filter((j) => {
    if (j.status !== "published") return false;
    if (qTitle && !(`${j.title || ""} ${j.company || ""}`.toLowerCase().includes(qTitle))) return false;
    if (qCity && !(j.city || "").toLowerCase().includes(qCity)) return false;
    if (qCat && !(j.category || "").toLowerCase().includes(qCat)) return false;
    if (qWork && j.workType !== qWork) return false;
    return true;
  });

  el.jobCountBadge.textContent = `${filtered.length} ilan`;
  el.jobsList.innerHTML = "";
  if (!filtered.length) {
    const empty = document.createElement("div");
    empty.className = "card muted";
    empty.textContent = "Uygun ilan bulunamadı.";
    el.jobsList.appendChild(empty);
    return;
  }
  filtered.forEach((job) => el.jobsList.appendChild(createJobCard(job, false)));
}

[el.searchTitle, el.filterCity, el.filterCategory, el.filterWorkType].forEach((input) => {
  input.addEventListener("input", renderFilteredJobs);
  input.addEventListener("change", renderFilteredJobs);
});

function openJobModal(job) {
  activeJobForModal = job;
  el.modalTitle.textContent = job.title || "";
  el.modalBody.innerHTML = "";

  const fields = [
    ["Şirket", job.company],
    ["Şehir / Çalışma", `${job.city} • ${job.workType}`],
    ["Kategori", job.category],
    ["Maaş", job.salary || "Belirtilmemiş"],
    ["Son Başvuru", job.deadline || "-"],
    ["Açıklama", job.description],
    ["Aranan Nitelikler", job.requirements]
  ];
  fields.forEach(([k, v]) => {
    const p = document.createElement("p");
    p.style.margin = "0";
    const strong = document.createElement("strong");
    strong.textContent = `${k}: `;
    p.append(strong, document.createTextNode(v || ""));
    el.modalBody.appendChild(p);
  });

  const existingApp = myApplicationsByJob.get(job.id);
  if (existingApp) {
    el.applyForm.classList.add("hidden");
    const statusP = document.createElement("p");
    statusP.className = "message ok";
    statusP.textContent = `Bu ilana zaten başvurdunuz. Durum: ${existingApp.status}`;
    el.modalBody.appendChild(statusP);
  } else {
    el.applyPhone.value = currentProfile?.phone || "";
    el.applyCvUrl.value = safeHttpsUrl(currentProfile?.cvUrl);
    el.applyCoverLetter.value = "";
    el.applyForm.classList.remove("hidden");
  }

  el.jobModal.classList.remove("hidden");
}

el.closeModalBtn.addEventListener("click", () => el.jobModal.classList.add("hidden"));

el.applyForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser || !activeJobForModal) return;
  const appId = `${currentUser.uid}_${activeJobForModal.id}`;
  const existing = await db.collection("applications").doc(appId).get();
  if (existing.exists) {
    return setMsg(el.appMessage, "Bu ilana zaten başvurdunuz.", "error");
  }

  const chosenCv = isSafeDownloadUrl(el.applyCvUrl.value) || isSafeDownloadUrl(currentProfile?.cvUrl);

  await db.collection("applications").doc(appId).set({
    jobId: activeJobForModal.id,
    jobTitle: activeJobForModal.title,
    employerId: activeJobForModal.employerId,
    applicantId: currentUser.uid,
    applicantName: currentProfile?.fullName || currentUser.email,
    applicantPhotoUrl: isSafeMediaUrl(currentProfile?.photoUrl),
    cvUrl: chosenCv,
    phone: sanitizeText(el.applyPhone.value),
    coverLetter: sanitizeText(el.applyCoverLetter.value),
    status: "Beklemede",
    createdAt: firebase.firestore.FieldValue.serverTimestamp()
  });

  el.jobModal.classList.add("hidden");
  setMsg(el.appMessage, "Başvurunuz CV bilginizle birlikte gönderildi.", "ok");
  await loadSeekerData();
});

async function toggleFavorite(jobId) {
  if (!currentUser) return;
  const favId = `${currentUser.uid}_${jobId}`;
  const ref = db.collection("favorites").doc(favId);
  if (myFavorites.has(jobId)) {
    await ref.delete();
    myFavorites.delete(jobId);
  } else {
    await ref.set({
      userId: currentUser.uid,
      jobId,
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    myFavorites.add(jobId);
  }
  renderFilteredJobs();
  renderFavorites();
}

function renderFavorites() {
  el.favoritesList.innerHTML = "";
  const favJobs = allJobs.filter((j) => myFavorites.has(j.id));
  if (!favJobs.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Henüz favori ilanınız yok.";
    el.favoritesList.appendChild(p);
    return;
  }
  favJobs.forEach((job) => el.favoritesList.appendChild(createJobCard(job, false)));
}

async function loadSeekerData() {
  const [favSnap, appSnap] = await Promise.all([
    db.collection("favorites").where("userId", "==", currentUser.uid).get(),
    db.collection("applications").where("applicantId", "==", currentUser.uid).get()
  ]);

  myFavorites = new Set(favSnap.docs.map((d) => d.data().jobId));
  myApplicationsByJob = new Map();
  el.myApplicationsList.innerHTML = "";

  if (appSnap.empty) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Henüz başvurunuz yok.";
    el.myApplicationsList.appendChild(p);
  } else {
    appSnap.forEach((doc) => {
      const a = doc.data();
      myApplicationsByJob.set(a.jobId, a);
      const item = document.createElement("div");
      item.className = "card stack";
      const h = document.createElement("strong");
      h.textContent = a.jobTitle || "";
      const st = document.createElement("span");
      st.className = "tag";
      st.textContent = `Durum: ${a.status}`;
      const p = document.createElement("p");
      p.className = "muted";
      p.style.margin = "0";
      p.textContent = a.coverLetter || "";
      item.append(h, st, p);
      const cv = isSafeDownloadUrl(a.cvUrl);
      if (cv) {
        const cvLink = document.createElement("a");
        cvLink.href = cv;
        cvLink.target = "_blank";
        cvLink.rel = "noopener noreferrer";
        cvLink.className = "btn btn-outline btn-sm";
        cvLink.textContent = "Gönderilen CV'yi Aç";
        item.appendChild(cvLink);
      }
      el.myApplicationsList.appendChild(item);
    });
  }
  renderFavorites();
}

el.jobForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!currentUser || currentProfile?.role !== "employer") return;

  const payload = {
    employerId: currentUser.uid,
    title: sanitizeText(document.getElementById("jobTitle").value),
    company: sanitizeText(document.getElementById("jobCompany").value),
    logoUrl: safeHttpsUrl(document.getElementById("jobLogoUrl").value),
    imageUrl: safeHttpsUrl(document.getElementById("jobImageUrl").value),
    city: sanitizeText(document.getElementById("jobCity").value),
    category: sanitizeText(document.getElementById("jobCategory").value),
    workType: document.getElementById("jobWorkType").value,
    salary: sanitizeText(document.getElementById("jobSalary").value),
    deadline: document.getElementById("jobDeadline").value,
    description: sanitizeText(document.getElementById("jobDescription").value),
    requirements: sanitizeText(document.getElementById("jobRequirements").value)
  };

  const editId = el.editingJobId.value;
  if (editId) {
    await db.collection("jobs").doc(editId).update(payload);
    setMsg(el.appMessage, "İlan güncellendi.", "ok");
  } else {
    await db.collection("jobs").add({
      ...payload,
      status: "published",
      createdAt: firebase.firestore.FieldValue.serverTimestamp()
    });
    setMsg(el.appMessage, "İlan yayınlandı.", "ok");
  }

  resetJobForm();
  await loadEmployerJobs();
  showView("myJobsView");
});

function startEditJob(job) {
  el.editingJobId.value = job.id;
  el.jobFormTitle.textContent = "İlanı Düzenle";
  el.cancelEditJobBtn.classList.remove("hidden");
  document.getElementById("jobTitle").value = job.title || "";
  document.getElementById("jobCompany").value = job.company || "";
  document.getElementById("jobLogoUrl").value = job.logoUrl || "";
  document.getElementById("jobImageUrl").value = job.imageUrl || "";
  document.getElementById("jobCity").value = job.city || "";
  document.getElementById("jobCategory").value = job.category || "";
  document.getElementById("jobWorkType").value = job.workType || "tam zamanlı";
  document.getElementById("jobSalary").value = job.salary || "";
  document.getElementById("jobDeadline").value = job.deadline || "";
  document.getElementById("jobDescription").value = job.description || "";
  document.getElementById("jobRequirements").value = job.requirements || "";
  showView("jobFormView");
}

function resetJobForm() {
  el.jobForm.reset();
  el.editingJobId.value = "";
  el.jobFormTitle.textContent = "Yeni İlan Ver";
  el.cancelEditJobBtn.classList.add("hidden");
}

el.cancelEditJobBtn.addEventListener("click", resetJobForm);

async function togglePublish(job) {
  const nextStatus = job.status === "published" ? "unpublished" : "published";
  await db.collection("jobs").doc(job.id).update({ status: nextStatus });
  await loadEmployerJobs();
}

async function deleteJob(jobId) {
  await db.collection("jobs").doc(jobId).delete();
  el.jobApplicationsCard.classList.add("hidden");
  await loadEmployerJobs();
}

async function loadJobApplications(job) {
  el.jobApplicationsCard.classList.remove("hidden");
  el.jobApplicationsTitle.textContent = `Gelen Başvurular — ${job.title}`;
  el.jobApplicationsList.innerHTML = "";

  const snap = await db.collection("applications").where("jobId", "==", job.id).get();
  if (snap.empty) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Bu ilana henüz başvuru yok.";
    el.jobApplicationsList.appendChild(p);
    return;
  }

  snap.forEach((doc) => {
    const a = doc.data();
    const row = document.createElement("div");
    row.className = "card stack";

    const head = document.createElement("div");
    head.className = "job-card-header";
    const photo = isSafeMediaUrl(a.applicantPhotoUrl);
    if (photo) {
      const img = document.createElement("img");
      img.src = photo;
      img.className = "avatar-sm";
      img.alt = a.applicantName || "Aday";
      head.appendChild(img);
    } else {
      const fb = document.createElement("div");
      fb.className = "avatar-sm-fallback";
      fb.textContent = (a.applicantName || "A").trim().charAt(0).toUpperCase();
      head.appendChild(fb);
    }

    const nameWrap = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = a.applicantName || "";
    const phone = document.createElement("div");
    phone.className = "muted";
    phone.textContent = a.phone || "";
    nameWrap.append(name, phone);
    head.appendChild(nameWrap);

    const cover = document.createElement("p");
    cover.style.margin = "0";
    cover.textContent = a.coverLetter || "";

    row.append(head, cover);

    const cv = isSafeDownloadUrl(a.cvUrl);
    if (cv) {
      const cvBtn = document.createElement("a");
      cvBtn.href = cv;
      cvBtn.target = "_blank";
      cvBtn.rel = "noopener noreferrer";
      cvBtn.className = "btn btn-outline btn-sm";
      cvBtn.textContent = "Adayın CV'sini Aç";
      row.appendChild(cvBtn);
    }

    const select = document.createElement("select");
    ["Beklemede", "İncelendi", "Kabul", "Red"].forEach((st) => {
      const opt = document.createElement("option");
      opt.value = st;
      opt.textContent = st;
      if (a.status === st) opt.selected = true;
      select.appendChild(opt);
    });
    select.addEventListener("change", async () => {
      await db.collection("applications").doc(doc.id).update({ status: select.value });
      setMsg(el.appMessage, "Başvuru durumu güncellendi.", "ok");
    });

    row.appendChild(select);
    el.jobApplicationsList.appendChild(row);
  });
}

async function loadEmployerJobs() {
  const snap = await db.collection("jobs").where("employerId", "==", currentUser.uid).get();
  el.myJobsList.innerHTML = "";
  if (snap.empty) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = "Henüz ilan vermediniz.";
    el.myJobsList.appendChild(p);
    return;
  }
  const list = snap.docs
    .map((d) => ({ id: d.id, ...d.data() }))
    .sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
  list.forEach((job) => el.myJobsList.appendChild(createJobCard(job, true)));
}

async function loadAllJobs() {
  const snap = await db.collection("jobs").orderBy("createdAt", "desc").get();
  allJobs = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
  renderFilteredJobs();
  renderFavorites();
}

auth.onAuthStateChanged(async (user) => {
  currentUser = user;
  if (!user) {
    el.authSection.classList.remove("hidden");
    el.heroBanner.classList.remove("hidden");
    el.appSection.classList.add("hidden");
    el.logoutBtn.classList.add("hidden");
    el.headerSubtitle.textContent = "";
    return;
  }

  const userDoc = await db.collection("users").doc(user.uid).get();
  currentProfile = userDoc.exists ? userDoc.data() : { role: "seeker" };

  el.authSection.classList.add("hidden");
  el.heroBanner.classList.add("hidden");
  el.appSection.classList.remove("hidden");
  el.logoutBtn.classList.remove("hidden");
  el.headerSubtitle.textContent = `${currentProfile.fullName || user.email} • ${
    currentProfile.role === "employer" ? "İşveren" : "İş Arayan"
  }`;

  document.getElementById("profileName").value = currentProfile.fullName || "";
  document.getElementById("profilePhone").value = currentProfile.phone || "";
  document.getElementById("profileCity").value = currentProfile.city || "";
  document.getElementById("profilePhotoUrl").value = safeHttpsUrl(currentProfile.photoUrl);
  document.getElementById("profileCvUrl").value = safeHttpsUrl(currentProfile.cvUrl);
  renderProfileHeader();

  buildNav(currentProfile.role);
  await loadAllJobs();

  if (currentProfile.role === "employer") {
    await loadEmployerJobs();
  } else {
    await loadSeekerData();
  }
});