'use strict';

/* ---------------------------------------------------------------------- *
 * State & API helper
 * ---------------------------------------------------------------------- */
const state = {
  token: localStorage.getItem('token') || null,
  user: null,
};

async function api(path, { method = 'GET', body, query } = {}) {
  let url = '/api' + path;
  if (query) {
    const qs = new URLSearchParams(
      Object.entries(query).filter(([, v]) => v !== undefined && v !== '')
    ).toString();
    if (qs) url += '?' + qs;
  }
  const headers = { 'Content-Type': 'application/json' };
  if (state.token) headers['Authorization'] = 'Bearer ' + state.token;

  const res = await fetch(url, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function setSession(token, user) {
  state.token = token;
  state.user = user;
  if (token) localStorage.setItem('token', token);
  else localStorage.removeItem('token');
  renderNav();
}

async function restoreSession() {
  if (!state.token) return;
  try {
    const { user } = await api('/auth/me');
    state.user = user;
  } catch {
    setSession(null, null);
  }
}

/* ---------------------------------------------------------------------- *
 * Small render helpers
 * ---------------------------------------------------------------------- */
function h(strings, ...values) {
  return strings.reduce((out, s, i) => out + s + (values[i] ?? ''), '');
}
function esc(str) {
  return String(str ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}
function money(amount, currency) {
  const n = Number(amount);
  return `${currency || 'USD'} ${n.toLocaleString(undefined, { maximumFractionDigits: 2 })}`;
}
function tierLabel(t) {
  return { low_cost: 'Budget', mid_range: 'Mid-range', high_cost: 'High-end' }[t] || t;
}
function propertyTypeLabel(t) {
  return { house: '🏠 House', office: '🏢 Office', stand: '📐 Stand', lodge: '🏡 Lodge' }[t] || t;
}
function banner(kind, text) {
  return `<div class="banner ${kind}">${esc(text)}</div>`;
}

const app = document.getElementById('app');
const navEl = document.getElementById('nav');
document.getElementById('navToggle').addEventListener('click', () => navEl.classList.toggle('open'));

const LISTER_ROLES = ['seller', 'landlord', 'lesser'];

function renderNav() {
  const loggedIn = Boolean(state.user);
  const isLister = loggedIn && (LISTER_ROLES.includes(state.user.role) || state.user.role === 'admin');
  navEl.innerHTML = `
    <a href="#/">Browse</a>
    ${isLister ? `<a href="#/post">Post a listing</a>` : ''}
    ${isLister ? `<a href="#/dashboard">My listings</a>` : ''}
    ${isLister ? `<a href="#/leads">Leads</a>` : ''}
    ${loggedIn ? `<a href="#/favorites">Favorites</a>` : ''}
    ${loggedIn ? `<a href="#/messages">Messages</a>` : ''}
    ${isLister ? `<a href="#/payments">Payments</a>` : ''}
    ${loggedIn && state.user.role === 'admin' ? `<a href="#/admin">Admin</a>` : ''}
    ${isLister ? `<span class="credits-pill" id="creditsPill" title="Unlock credits">🔓 …</span>` : ''}
    ${loggedIn
      ? `<button id="logoutBtn">Log out (${esc(state.user.name)})</button>`
      : `<a href="#/login">Log in</a><a href="#/register" class="cta">Sign up</a>`}
  `;
  const logoutBtn = document.getElementById('logoutBtn');
  if (logoutBtn) {
    logoutBtn.addEventListener('click', async () => {
      try { await api('/auth/logout', { method: 'POST' }); } catch {}
      setSession(null, null);
      location.hash = '#/';
    });
  }
  refreshCreditsPill();
}

async function refreshCreditsPill() {
  const pill = document.getElementById('creditsPill');
  if (!pill) return;
  try {
    const { credits } = await api('/credits/mine');
    pill.textContent = `🔓 ${credits}`;
  } catch { /* not logged in yet or request failed — leave as-is */ }
}

function requireAuth() {
  if (!state.user) {
    location.hash = '#/login';
    return false;
  }
  return true;
}

/* ---------------------------------------------------------------------- *
 * Views
 * ---------------------------------------------------------------------- */
function listingCard(l) {
  const img = l.images && l.images[0];
  return `
    <a class="listing-card" href="#/listing/${l.id}">
      <div class="thumb">${img ? `<img src="${esc(img)}" alt="">` : '🏡'}</div>
      <div class="body">
        <div class="meta-row">
          <span class="tag ${l.price_tier}">${tierLabel(l.price_tier)}</span>
          <span class="tag">${l.listing_type === 'rent' ? 'For rent' : 'For sale'}</span>
          <span class="tag">${propertyTypeLabel(l.property_type)}</span>
          ${l.source === 'external' ? `<span class="tag external">${esc(l.external_source || 'External')}</span>` : ''}
        </div>
        <strong>${esc(l.title)}</strong>
        <div class="price">${money(l.price, l.currency)}${l.listing_type === 'rent' ? ' / mo' : ''}</div>
        <div class="meta-row">
          ${l.city ? `<span>📍 ${esc(l.city)}</span>` : ''}
          ${l.bedrooms != null ? `<span>🛏 ${l.bedrooms}</span>` : ''}
          ${l.bathrooms != null ? `<span>🛁 ${l.bathrooms}</span>` : ''}
        </div>
      </div>
    </a>`;
}

async function viewBrowse(params) {
  const q = Object.fromEntries(new URLSearchParams(params));
  app.innerHTML = `
    <h1>Find your next home</h1>
    <p class="muted">Budget rentals to high-end sales — all in one place.</p>
    <form id="filterForm" class="filters">
      <input type="text" name="q" placeholder="Search title/description" value="${esc(q.q || '')}">
      <input type="text" name="city" placeholder="City / area" value="${esc(q.city || '')}">
      <select name="type">
        <option value="">Sale or rent</option>
        <option value="sale" ${q.type === 'sale' ? 'selected' : ''}>For sale</option>
        <option value="rent" ${q.type === 'rent' ? 'selected' : ''}>For rent</option>
      </select>
      <select name="property_type">
        <option value="">Any property type</option>
        <option value="house" ${q.property_type === 'house' ? 'selected' : ''}>House</option>
        <option value="office" ${q.property_type === 'office' ? 'selected' : ''}>Office</option>
        <option value="stand" ${q.property_type === 'stand' ? 'selected' : ''}>Stand</option>
        <option value="lodge" ${q.property_type === 'lodge' ? 'selected' : ''}>Lodge</option>
      </select>
      <select name="tier">
        <option value="">Any price tier</option>
        <option value="low_cost" ${q.tier === 'low_cost' ? 'selected' : ''}>Budget</option>
        <option value="mid_range" ${q.tier === 'mid_range' ? 'selected' : ''}>Mid-range</option>
        <option value="high_cost" ${q.tier === 'high_cost' ? 'selected' : ''}>High-end</option>
      </select>
      <input type="number" name="minPrice" placeholder="Min price" value="${esc(q.minPrice || '')}">
      <input type="number" name="maxPrice" placeholder="Max price" value="${esc(q.maxPrice || '')}">
      <input type="number" name="bedrooms" placeholder="Min bedrooms" value="${esc(q.bedrooms || '')}">
      <div class="actions">
        <button class="btn btn-primary" type="submit">Search</button>
        <button class="btn" type="button" id="clearFilters">Clear</button>
      </div>
    </form>
    <div id="results">Loading…</div>
  `;

  document.getElementById('filterForm').addEventListener('submit', e => {
    e.preventDefault();
    const fd = new URLSearchParams(new FormData(e.target));
    location.hash = '#/?' + fd.toString();
  });
  document.getElementById('clearFilters').addEventListener('click', () => { location.hash = '#/'; });

  try {
    const { results, total } = await api('/listings', { query: q });
    const resultsEl = document.getElementById('results');
    resultsEl.innerHTML = `
      <p class="muted">${total} listing${total === 1 ? '' : 's'} found</p>
      <div class="grid">${results.map(listingCard).join('') || '<p class="muted">No listings match those filters yet.</p>'}</div>
    `;
  } catch (err) {
    document.getElementById('results').innerHTML = banner('error', err.message);
  }
}

async function viewListingDetail(id) {
  app.innerHTML = `<p class="muted">Loading…</p>`;
  let listing;
  try {
    ({ listing } = await api(`/listings/${id}`));
  } catch (err) {
    app.innerHTML = banner('error', err.message);
    return;
  }
  const imgs = listing.images || [];
  const isOwner = state.user && listing.owner_id === state.user.id;

  app.innerHTML = `
    <a href="#/">&larr; Back to browse</a>
    <div class="detail-grid" style="margin-top:14px">
      <div>
        <div class="gallery">
          ${imgs.length ? imgs.map(u => `<img src="${esc(u)}">`).join('') : `<div class="thumb" style="height:220px">🏡</div>`}
        </div>
        <h1 style="margin-top:16px">${esc(listing.title)}</h1>
        <div class="meta-row">
          <span class="tag ${listing.price_tier}">${tierLabel(listing.price_tier)}</span>
          <span class="tag">${listing.listing_type === 'rent' ? 'For rent' : 'For sale'}</span>
          <span class="tag">${propertyTypeLabel(listing.property_type)}</span>
          ${listing.source === 'external' ? `<span class="tag external">via ${esc(listing.external_source)}</span>` : ''}
        </div>
        <p class="price">${money(listing.price, listing.currency)}${listing.listing_type === 'rent' ? ' / mo' : ''}</p>
        <p>${esc(listing.description || 'No description provided.')}</p>
        <div class="meta-row">
          ${listing.city ? `<span>📍 ${esc(listing.city)} ${esc(listing.location_text || '')}</span>` : ''}
          ${listing.bedrooms != null ? `<span>🛏 ${listing.bedrooms} bed</span>` : ''}
          ${listing.bathrooms != null ? `<span>🛁 ${listing.bathrooms} bath</span>` : ''}
          ${listing.size_sqm ? `<span>📐 ${listing.size_sqm} m²</span>` : ''}
        </div>
        ${listing.external_url ? `<p><a href="${esc(listing.external_url)}" target="_blank" rel="noopener">View original listing ↗</a></p>` : ''}
      </div>
      <div>
        <div class="card">
          ${isOwner ? `
            <p class="muted">This is your listing.</p>
            <a class="btn" href="#/dashboard">Manage listing</a>
          ` : `
            <h2>Interested?</h2>
            <div id="contactArea"></div>
            ${listing.listing_type === 'rent' && listing.owner_id ? `
              <h2 style="margin-top:18px">Apply as tenant</h2>
              <p class="muted" style="margin-top:-6px;font-size:0.85rem">
                Your details are sent to the landlord, who unlocks them with a credit —
                this keeps your contact info from being spammed by every viewer.
              </p>
              <div id="leadMsg"></div>
              <form id="leadForm" class="form">
                <label>Full name<input type="text" name="full_name" required></label>
                <label>Phone<input type="tel" name="phone" required></label>
                <label>Current location<input type="text" name="location_text"></label>
                <label>Occupation / where you work<input type="text" name="occupation"></label>
                <div class="form-row">
                  <label>Next of kin name<input type="text" name="next_of_kin_name"></label>
                  <label>Next of kin phone<input type="tel" name="next_of_kin_phone"></label>
                </div>
                <button class="btn btn-primary" type="submit">Submit application</button>
              </form>
            ` : ''}
          `}
          <div style="margin-top:14px">
            <button class="btn btn-sm" id="favBtn">☆ Save to favorites</button>
          </div>
          ${listing.listing_type === 'rent' || listing.listing_type === 'sale' ? `
            <div style="margin-top:14px">
              <a class="btn btn-sm" href="#/payments?listing_id=${listing.id}&amount=${listing.price}">💳 Make a payment for this listing</a>
            </div>` : ''}
        </div>
      </div>
    </div>
  `;

  document.getElementById('favBtn').addEventListener('click', async () => {
    if (!requireAuth()) return;
    try { await api(`/favorites/${listing.id}`, { method: 'POST' }); alert('Saved to favorites'); }
    catch (err) { alert(err.message); }
  });

  const contactArea = document.getElementById('contactArea');
  if (contactArea) {
    if (!state.user) {
      contactArea.innerHTML = `<p class="muted"><a href="#/login">Log in</a> to contact the owner.</p>`;
    } else if (listing.owner_id) {
      contactArea.innerHTML = `
        <form id="contactForm" class="form">
          <textarea name="body" rows="3" placeholder="Hi, I'm interested in this property…" required></textarea>
          <button class="btn btn-primary" type="submit">Send message</button>
        </form>`;
      document.getElementById('contactForm').addEventListener('submit', async e => {
        e.preventDefault();
        const text = e.target.body.value.trim();
        if (!text) return;
        try {
          await api('/messages', { method: 'POST', body: { listing_id: listing.id, recipient_id: listing.owner_id, body: text } });
          location.hash = `#/messages/${listing.owner_id}`;
        } catch (err) { alert(err.message); }
      });
    } else {
      contactArea.innerHTML = `<p class="muted">This listing was imported from an external marketplace — use the original listing link to contact the seller.</p>`;
    }
  }

  const leadForm = document.getElementById('leadForm');
  if (leadForm) {
    leadForm.addEventListener('submit', async e => {
      e.preventDefault();
      if (!requireAuth()) return;
      const fd = new FormData(e.target);
      const payload = Object.fromEntries(fd);
      payload.listing_id = listing.id;
      try {
        await api('/leads', { method: 'POST', body: payload });
        document.getElementById('leadMsg').innerHTML = banner('success',
          'Application sent — the landlord will unlock your details to get in touch.');
        e.target.reset();
      } catch (err) {
        document.getElementById('leadMsg').innerHTML = banner('error', err.message);
      }
    });
  }
}

function viewLogin() {
  app.innerHTML = `
    <h1>Log in</h1>
    <div id="msg"></div>
    <form id="loginForm" class="form">
      <label>Email<input type="email" name="email" required></label>
      <label>Password<input type="password" name="password" required></label>
      <button class="btn btn-primary" type="submit">Log in</button>
    </form>
    <p class="muted">No account yet? <a href="#/register">Sign up</a></p>
  `;
  document.getElementById('loginForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { token, user } = await api('/auth/login', { method: 'POST', body: Object.fromEntries(fd) });
      setSession(token, user);
      location.hash = '#/';
    } catch (err) {
      document.getElementById('msg').innerHTML = banner('error', err.message);
    }
  });
}

const CATEGORY_LABELS = {
  accommodation: 'Accommodation (houses)',
  office: 'Offices',
  stand: 'Stands',
  lodge: 'Lodges',
};
const CATEGORY_ROLE_OPTIONS = {
  accommodation: [
    ['buyer', 'Buyer / renter — looking for a home'],
    ['seller', 'Seller'],
    ['landlord', 'Landlord — renting out a house'],
  ],
  lodge: [
    ['buyer', 'Buyer / guest — looking for a lodge'],
    ['seller', 'Seller'],
    ['landlord', 'Landlord — renting out a lodge'],
  ],
  office: [
    ['lessee', 'Lessee — renting an office'],
    ['lesser', 'Lesser — leasing out an office'],
  ],
  stand: [
    ['buyer', 'Buyer — looking for a stand'],
    ['seller', 'Seller'],
  ],
};

function renderRoleOptions(category) {
  const area = document.getElementById('roleArea');
  if (!category || !CATEGORY_ROLE_OPTIONS[category]) {
    area.innerHTML = '';
    return;
  }
  area.innerHTML = `
    <label>I am a…
      <select name="role" required>
        ${CATEGORY_ROLE_OPTIONS[category].map(([val, label]) => `<option value="${val}">${esc(label)}</option>`).join('')}
      </select>
    </label>
  `;
}

function viewRegister() {
  app.innerHTML = `
    <h1>Create your account</h1>
    <div id="msg"></div>
    <form id="registerForm" class="form">
      <label>Full name<input type="text" name="name" required></label>
      <label>Email<input type="email" name="email" required></label>
      <label>Phone<input type="tel" name="phone" placeholder="+263 7..."></label>
      <label>Password (min 8 characters)<input type="password" name="password" minlength="8" required></label>
      <label>What are you looking for?
        <select name="property_category" id="categorySelect" required>
          <option value="">Select a category…</option>
          ${Object.entries(CATEGORY_LABELS).map(([val, label]) => `<option value="${val}">${esc(label)}</option>`).join('')}
        </select>
      </label>
      <div id="roleArea"></div>
      <button class="btn btn-primary" type="submit">Sign up</button>
    </form>
  `;
  document.getElementById('categorySelect').addEventListener('change', e => {
    renderRoleOptions(e.target.value);
  });
  document.getElementById('registerForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    if (!fd.get('role')) {
      document.getElementById('msg').innerHTML = banner('error', 'Please choose a category, then what you are.');
      return;
    }
    try {
      const { token, user } = await api('/auth/register', { method: 'POST', body: Object.fromEntries(fd) });
      setSession(token, user);
      location.hash = '#/';
    } catch (err) {
      document.getElementById('msg').innerHTML = banner('error', err.message);
    }
  });
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function viewPostListing() {
  if (!requireAuth()) return;
  if (!LISTER_ROLES.includes(state.user.role) && state.user.role !== 'admin') {
    app.innerHTML = `<h1>Post a listing</h1>` + banner('error',
      'Only landlords, sellers and office lessers can post listings. ' +
      'As a buyer, lessee or tenant you can browse and message listers from their listing pages.');
    return;
  }
  app.innerHTML = `
    <h1>Post a listing</h1>
    <div id="msg"></div>
    <form id="postForm" class="form">
      <label>Title<input type="text" name="title" required></label>
      <label>Description<textarea name="description" rows="4"></textarea></label>
      <div class="form-row">
        <label>Listing type
          <select name="listing_type" required>
            <option value="sale">For sale</option>
            <option value="rent">For rent</option>
          </select>
        </label>
        <label>Property type
          <select name="property_type" required>
            <option value="house">House</option>
            <option value="office">Office</option>
            <option value="stand">Stand</option>
            <option value="lodge">Lodge</option>
          </select>
        </label>
      </div>
      <div class="form-row">
        <label>Price tier
          <select name="price_tier">
            <option value="low_cost">Budget</option>
            <option value="mid_range">Mid-range</option>
            <option value="high_cost">High-end</option>
          </select>
        </label>
      </div>
      <div class="form-row">
        <label>Price<input type="number" name="price" min="0" step="0.01" required></label>
        <label>Currency
          <select name="currency">
            <option value="USD">USD</option>
            <option value="ZAR">ZAR</option>
            <option value="ZWL">ZWL</option>
          </select>
        </label>
      </div>
      <div class="form-row">
        <label>City<input type="text" name="city"></label>
        <label>Address / area<input type="text" name="location_text"></label>
      </div>
      <div class="form-row">
        <label>Bedrooms<input type="number" name="bedrooms" min="0"></label>
        <label>Bathrooms<input type="number" name="bathrooms" min="0"></label>
      </div>
      <label>Size (m²)<input type="number" name="size_sqm" min="0" step="0.1"></label>
      <label>Photos<input type="file" name="images" accept="image/png,image/jpeg,image/webp" multiple></label>
      <button class="btn btn-primary" type="submit">Publish listing</button>
    </form>
  `;
  document.getElementById('postForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const msgEl = document.getElementById('msg');
    msgEl.innerHTML = banner('info', 'Publishing…');
    try {
      const files = Array.from(e.target.images.files || []);
      const images = [];
      for (const file of files.slice(0, 8)) {
        const dataUrl = await fileToDataUrl(file);
        const { url } = await api('/uploads', { method: 'POST', body: { dataUrl } });
        images.push(url);
      }
      const payload = Object.fromEntries(fd);
      delete payload.images;
      payload.images = images;
      const { listing } = await api('/listings', { method: 'POST', body: payload });
      location.hash = `#/listing/${listing.id}`;
    } catch (err) {
      msgEl.innerHTML = banner('error', err.message);
    }
  });
}

async function viewDashboard() {
  if (!requireAuth()) return;
  app.innerHTML = `<h1>My listings</h1><div id="list">Loading…</div>`;
  try {
    const { results } = await api('/listings', { query: { source: 'internal', pageSize: 50 } });
    const mine = results.filter(l => l.owner_id === state.user.id);
    document.getElementById('list').innerHTML = mine.length ? `
      <table>
        <thead><tr><th>Title</th><th>Type</th><th>Price</th><th>Status</th><th></th></tr></thead>
        <tbody>${mine.map(l => `
          <tr>
            <td><a href="#/listing/${l.id}">${esc(l.title)}</a></td>
            <td>${l.listing_type}</td>
            <td>${money(l.price, l.currency)}</td>
            <td>${l.status}</td>
            <td>
              <select data-id="${l.id}" class="statusSelect">
                ${['active', 'pending', 'sold', 'rented', 'removed'].map(s => `<option value="${s}" ${s === l.status ? 'selected' : ''}>${s}</option>`).join('')}
              </select>
            </td>
          </tr>`).join('')}
        </tbody>
      </table>
    ` : `<p class="muted">You haven't posted any listings yet. <a href="#/post">Post one now</a>.</p>`;

    document.querySelectorAll('.statusSelect').forEach(sel => {
      sel.addEventListener('change', async () => {
        try { await api(`/listings/${sel.dataset.id}`, { method: 'PATCH', body: { status: sel.value } }); }
        catch (err) { alert(err.message); }
      });
    });
  } catch (err) {
    document.getElementById('list').innerHTML = banner('error', err.message);
  }
}

async function viewFavorites() {
  if (!requireAuth()) return;
  app.innerHTML = `<h1>Favorites</h1><div id="list">Loading…</div>`;
  try {
    const { favorites } = await api('/favorites');
    document.getElementById('list').innerHTML = favorites.length
      ? `<div class="grid">${favorites.map(listingCard).join('')}</div>`
      : `<p class="muted">No favorites saved yet.</p>`;
  } catch (err) {
    document.getElementById('list').innerHTML = banner('error', err.message);
  }
}

async function viewMessagesInbox() {
  if (!requireAuth()) return;
  app.innerHTML = `<h1>Messages</h1><div id="list">Loading…</div>`;
  try {
    const { conversations } = await api('/messages/inbox');
    document.getElementById('list').innerHTML = conversations.length ? conversations.map(c => `
      <a class="card" style="display:block;margin-bottom:10px" href="#/messages/${c.with.id}">
        <strong>${esc(c.with.name)}</strong> <span class="tag">${esc(c.with.role)}</span>
        ${c.locked ? `<span class="tag locked">🔒 locked</span>` : ''}
        <p class="muted" style="margin:4px 0 0">${
          c.locked ? 'New message — unlock to view' : esc((c.lastMessage.body || '').slice(0, 80))
        }</p>
      </a>
    `).join('') : `<p class="muted">No conversations yet. Messages you send from a listing page will show up here.</p>`;
  } catch (err) {
    document.getElementById('list').innerHTML = banner('error', err.message);
  }
}

async function viewMessageThread(otherUserId) {
  if (!requireAuth()) return;
  app.innerHTML = `
    <a href="#/messages">&larr; Inbox</a>
    <h1 style="margin-top:10px">Conversation</h1>
    <div id="unlockArea"></div>
    <div id="thread" class="thread">Loading…</div>
    <form id="replyForm" class="form" style="margin-top:12px">
      <textarea name="body" rows="2" placeholder="Type a message…" required></textarea>
      <button class="btn btn-primary" type="submit">Send</button>
    </form>
  `;
  async function load() {
    const { messages, locked, credits } = await api(`/messages/thread/${otherUserId}`);
    document.getElementById('thread').innerHTML = messages.map(m => `
      <div class="msg ${m.sender_id === state.user.id ? 'mine' : ''}">${
        m.locked ? '🔒 <em>Locked message — unlock this conversation to read it</em>' : esc(m.body)
      }</div>
    `).join('') || '<p class="muted">Say hello 👋</p>';

    const unlockArea = document.getElementById('unlockArea');
    if (locked) {
      unlockArea.innerHTML = banner('info',
        `This conversation is locked. Unlock it for 1 credit to read their messages (you have ${credits}).`) +
        `<button class="btn btn-primary btn-sm" id="unlockThreadBtn" style="margin-bottom:12px">🔓 Unlock conversation (1 credit)</button>`;
      document.getElementById('unlockThreadBtn').addEventListener('click', async () => {
        try {
          await api('/messages/unlock', { method: 'POST', body: { other_user_id: Number(otherUserId) } });
          await load();
          refreshCreditsPill();
        } catch (err) {
          unlockArea.innerHTML = banner('error', err.message) +
            (err.data && err.data.credits === 0 ? `<a class="btn btn-sm" href="#/payments">Buy an unlock pack</a>` : '');
        }
      });
    } else {
      unlockArea.innerHTML = '';
    }
  }
  try { await load(); } catch (err) { document.getElementById('thread').innerHTML = banner('error', err.message); }

  document.getElementById('replyForm').addEventListener('submit', async e => {
    e.preventDefault();
    const text = e.target.body.value.trim();
    if (!text) return;
    try {
      await api('/messages', { method: 'POST', body: { recipient_id: Number(otherUserId), body: text } });
      e.target.body.value = '';
      await load();
    } catch (err) { alert(err.message); }
  });
}

async function viewLeads() {
  if (!requireAuth()) return;
  app.innerHTML = `
    <h1>Leads</h1>
    <p class="muted">Tenant applications on your listings. Unlock each one for 1 credit to see full contact details.</p>
    <div id="list">Loading…</div>
  `;
  try {
    const { leads, credits } = await api('/leads');
    document.getElementById('list').innerHTML = `
      <p>Credits available: <strong>${credits}</strong> &nbsp;
        <a class="btn btn-sm" href="#/payments">Buy unlock pack</a></p>
      ${leads.length ? leads.map(l => `
        <div class="card" style="margin-bottom:12px" data-lead="${l.id}">
          <div class="meta-row" style="justify-content:space-between">
            <strong>${esc(l.listing_title)}</strong>
            <span class="tag">${new Date(l.created_at).toLocaleDateString()}</span>
          </div>
          <p style="margin:8px 0 4px"><strong>${esc(l.full_name)}</strong> — ${esc(l.phone)}</p>
          ${l.unlocked ? `
            <p class="muted" style="margin:2px 0">📍 ${esc(l.location_text || '—')}</p>
            <p class="muted" style="margin:2px 0">💼 ${esc(l.occupation || '—')}</p>
            <p class="muted" style="margin:2px 0">👤 Next of kin: ${esc(l.next_of_kin_name || '—')} (${esc(l.next_of_kin_phone || '—')})</p>
          ` : `
            <button class="btn btn-primary btn-sm unlockLeadBtn" data-id="${l.id}">🔓 Unlock (1 credit)</button>
          `}
        </div>
      `).join('') : `<p class="muted">No applications yet.</p>`}
    `;
    document.querySelectorAll('.unlockLeadBtn').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/leads/${btn.dataset.id}/unlock`, { method: 'POST' });
          await viewLeads();
          refreshCreditsPill();
        } catch (err) {
          alert(err.message);
          if (err.data && err.data.credits === 0) location.hash = '#/payments';
        }
      });
    });
  } catch (err) {
    document.getElementById('list').innerHTML = banner('error', err.message);
  }
}

async function viewPayments(params) {
  if (!requireAuth()) return;
  const q = Object.fromEntries(new URLSearchParams(params));
  app.innerHTML = `
    <h1>Payments</h1>
    <div class="card" style="max-width:480px;margin-bottom:24px" id="unlockPackCard">
      <h2>🔓 Buy unlock credits</h2>
      <p class="muted">Credits unlock tenant leads and locked message threads.</p>
      <p id="creditsNow" class="muted">Loading balance…</p>
      <div id="packMsg"></div>
      <form id="packForm" class="form">
        <label>Provider
          <select name="provider">
            <option value="ecocash">EcoCash</option>
            <option value="onemoney">OneMoney</option>
            <option value="paypal">PayPal</option>
          </select>
        </label>
        <button class="btn btn-primary" type="submit" id="packBtn">Buy pack</button>
      </form>
      <p class="muted" style="font-size:0.82rem;margin-top:10px">
        EcoCash isn't on a merchant API yet, so you'll be asked to send money to a phone number directly,
        then wait for confirmation (not instant).
      </p>
    </div>
    <div class="card" style="max-width:480px;margin-bottom:24px">
      <h2>Make a payment</h2>
      <div id="payMsg"></div>
      <form id="payForm" class="form">
        <input type="hidden" name="listing_id" value="${esc(q.listing_id || '')}">
        <label>Purpose
          <select name="purpose">
            <option value="listing_fee">Listing fee</option>
            <option value="deposit">Deposit</option>
            <option value="full_payment">Full payment</option>
          </select>
        </label>
        <label>Provider
          <select name="provider">
            <option value="ecocash">EcoCash</option>
            <option value="onemoney">OneMoney</option>
            <option value="paypal">PayPal</option>
          </select>
        </label>
        <div class="form-row">
          <label>Amount<input type="number" name="amount" min="0" step="0.01" value="${esc(q.amount || '')}" required></label>
          <label>Currency
            <select name="currency"><option value="USD">USD</option><option value="ZAR">ZAR</option></select>
          </label>
        </div>
        <button class="btn btn-primary" type="submit">Pay now</button>
      </form>
      <p class="muted" style="font-size:0.82rem;margin-top:10px">
        Choosing EcoCash will show a phone number to send money to directly — there's no merchant API yet,
        so confirmation happens manually, not instantly.
      </p>
    </div>
    <h2>My payment history</h2>
    <div id="history">Loading…</div>
  `;

  let packConfig = { unlock_pack_size: 5, unlock_pack_price: 10, unlock_pack_currency: 'USD' };
  try {
    packConfig = await api('/public-config');
    const { credits } = await api('/credits/mine');
    document.getElementById('creditsNow').textContent = `You have ${credits} credit(s).`;
    document.getElementById('packBtn').textContent =
      `Buy ${packConfig.unlock_pack_size} credits — ${money(packConfig.unlock_pack_price, packConfig.unlock_pack_currency)}`;
  } catch { /* fall back to defaults shown above */ }

  document.getElementById('packForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      const { payment, note } = await api('/payments', {
        method: 'POST',
        body: { provider: fd.get('provider'), purpose: 'unlock_pack' },
      });
      document.getElementById('packMsg').innerHTML = banner('info',
        `Payment ${payment.status}. ${note || ''} An admin (or a live provider webhook) needs to mark it completed before your credits land.`);
      await loadHistory();
    } catch (err) {
      document.getElementById('packMsg').innerHTML = banner('error', err.message);
    }
  });

  document.getElementById('payForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    const payload = Object.fromEntries(fd);
    if (!payload.listing_id) delete payload.listing_id;
    try {
      const { payment, note } = await api('/payments', { method: 'POST', body: payload });
      document.getElementById('payMsg').innerHTML = banner('success',
        `Payment ${payment.status}. ${note || ''}`);
      await loadHistory();
    } catch (err) {
      document.getElementById('payMsg').innerHTML = banner('error', err.message);
    }
  });

  async function loadHistory() {
    const { payments } = await api('/payments/mine');
    document.getElementById('history').innerHTML = payments.length ? `
      <table>
        <thead><tr><th>Date</th><th>Provider</th><th>Purpose</th><th>Amount</th><th>Status</th></tr></thead>
        <tbody>${payments.map(p => `
          <tr><td>${esc(p.created_at)}</td><td>${esc(p.provider)}</td><td>${esc(p.purpose)}</td>
          <td>${money(p.amount, p.currency)}</td><td>${esc(p.status)}</td></tr>
        `).join('')}</tbody>
      </table>` : `<p class="muted">No payments yet.</p>`;
  }
  try { await loadHistory(); } catch (err) { document.getElementById('history').innerHTML = banner('error', err.message); }
}

async function viewAdmin() {
  if (!requireAuth()) return;
  if (state.user.role !== 'admin') {
    app.innerHTML = banner('error', 'Admin access only.');
    return;
  }
  app.innerHTML = `
    <h1>Admin dashboard</h1>
    <div id="stats" class="stat-grid"></div>
    <h2>Import external listing</h2>
    <div id="importMsg"></div>
    <form id="importForm" class="form">
      <label>Title<input type="text" name="title" required></label>
      <div class="form-row">
        <label>Type<select name="listing_type"><option value="sale">Sale</option><option value="rent">Rent</option></select></label>
        <label>Tier<select name="price_tier"><option value="low_cost">Budget</option><option value="mid_range">Mid-range</option><option value="high_cost">High-end</option></select></label>
      </div>
      <div class="form-row">
        <label>Price<input type="number" name="price" step="0.01" required></label>
        <label>Currency<input type="text" name="currency" value="USD"></label>
      </div>
      <label>City<input type="text" name="city"></label>
      <label>External source name<input type="text" name="external_source" placeholder="e.g. PartnerSite API" required></label>
      <label>External URL<input type="url" name="external_url" required></label>
      <button class="btn btn-primary" type="submit">Import</button>
    </form>
    <h2 style="margin-top:28px">Recent users</h2>
    <div id="users">Loading…</div>
    <h2 style="margin-top:28px">Recent payments</h2>
    <div id="payments">Loading…</div>
  `;

  try {
    const stats = await api('/admin/stats');
    document.getElementById('stats').innerHTML = `
      <div class="stat-card"><div class="num">${stats.users}</div>Users</div>
      <div class="stat-card"><div class="num">${stats.listings}</div>Active listings</div>
      <div class="stat-card"><div class="num">${stats.pending_listings}</div>Pending review</div>
      <div class="stat-card"><div class="num">${stats.completed_payments}</div>Completed payments</div>
    `;
    const { users } = await api('/admin/users');
    document.getElementById('users').innerHTML = `
      <table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Joined</th></tr></thead>
      <tbody>${users.slice(0, 20).map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td>${esc(u.role)}</td><td>${esc(u.created_at)}</td></tr>`).join('')}</tbody></table>`;
    const { payments } = await api('/admin/payments');
    document.getElementById('payments').innerHTML = `
      <p class="muted" style="font-size:0.85rem">
        "Mark completed" stands in for a real provider webhook until live credentials are configured —
        it's what actually grants unlock-pack credits in testing.
      </p>
      <table><thead><tr><th>Date</th><th>Provider</th><th>Purpose</th><th>Amount</th><th>Status</th><th></th></tr></thead>
      <tbody>${payments.slice(0, 30).map(p => `
        <tr>
          <td>${esc(p.created_at)}</td><td>${esc(p.provider)}</td><td>${esc(p.purpose)}</td>
          <td>${money(p.amount, p.currency)}</td><td>${esc(p.status)}</td>
          <td>${p.status === 'pending' ? `
            <button class="btn btn-sm markPaidBtn" data-id="${p.id}">Mark completed</button>
          ` : ''}</td>
        </tr>`).join('')}</tbody></table>`;
    document.querySelectorAll('.markPaidBtn').forEach(btn => {
      btn.addEventListener('click', async () => {
        try {
          await api(`/admin/payments/${btn.dataset.id}`, { method: 'PATCH', body: { status: 'completed' } });
          await viewAdmin();
        } catch (err) { alert(err.message); }
      });
    });
  } catch (err) {
    document.getElementById('stats').innerHTML = banner('error', err.message);
  }

  document.getElementById('importForm').addEventListener('submit', async e => {
    e.preventDefault();
    const fd = new FormData(e.target);
    try {
      await api('/listings/import', { method: 'POST', body: Object.fromEntries(fd) });
      document.getElementById('importMsg').innerHTML = banner('success', 'Imported.');
      e.target.reset();
    } catch (err) {
      document.getElementById('importMsg').innerHTML = banner('error', err.message);
    }
  });
}

/* ---------------------------------------------------------------------- *
 * Router
 * ---------------------------------------------------------------------- */
async function router() {
  navEl.classList.remove('open');
  const hash = location.hash.slice(1) || '/';
  const [routePath, queryString] = hash.split('?');
  const segments = routePath.split('/').filter(Boolean);

  if (segments.length === 0) return viewBrowse(queryString);
  if (segments[0] === 'login') return viewLogin();
  if (segments[0] === 'register') return viewRegister();
  if (segments[0] === 'post') return viewPostListing();
  if (segments[0] === 'dashboard') return viewDashboard();
  if (segments[0] === 'favorites') return viewFavorites();
  if (segments[0] === 'leads') return viewLeads();
  if (segments[0] === 'payments') return viewPayments(queryString);
  if (segments[0] === 'admin') return viewAdmin();
  if (segments[0] === 'listing' && segments[1]) return viewListingDetail(segments[1]);
  if (segments[0] === 'messages' && !segments[1]) return viewMessagesInbox();
  if (segments[0] === 'messages' && segments[1]) return viewMessageThread(segments[1]);

  app.innerHTML = banner('error', 'Page not found.') + `<a href="#/">Go home</a>`;
}

window.addEventListener('hashchange', router);
window.addEventListener('DOMContentLoaded', async () => {
  renderNav();
  await restoreSession();
  renderNav();
  router();
});
