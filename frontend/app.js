// =====================================================================
// GOLDEN MART POS — Frontend logic (no build step, just open in a browser)
// =====================================================================
// API_BASE is relative on purpose: the backend now serves this frontend
// from the SAME origin (see src/app.js), so '/api' always points to the
// right place whether you're running locally, in Docker, or on a cloud
// host like Render. No URL to edit, ever.
const API_BASE = '/api';

const state = {
  token: localStorage.getItem('pos_token') || null,
  user: JSON.parse(localStorage.getItem('pos_user') || 'null'),
  products: [],
  suppliers: [],
  cart: [],          // [{ product_id, name, unit_price, quantity, stock }]
  paymentMethod: 'cash',
};

// ---------------------------------------------------------------------
// API helper — attaches the JWT, parses JSON, throws readable errors
// ---------------------------------------------------------------------
async function api(path, { method = 'GET', body } = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(state.token ? { Authorization: `Bearer ${state.token}` } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

async function downloadFile(path, filename) {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { Authorization: `Bearer ${state.token}` },
  });
  if (!res.ok) { alert('Could not download report.'); return; }
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename;
  document.body.appendChild(a); a.click(); a.remove();
  URL.revokeObjectURL(url);
}

function money(n) {
  return 'Ks ' + Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
}

// =====================================================================
// LOGIN
// =====================================================================
const loginView = document.getElementById('loginView');
const appShell = document.getElementById('appShell');

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const username = document.getElementById('loginUsername').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errEl = document.getElementById('loginError');
  errEl.hidden = true;

  try {
    const data = await api('/auth/login', { method: 'POST', body: { username, password } });
    state.token = data.token;
    state.user = data.user;
    localStorage.setItem('pos_token', state.token);
    localStorage.setItem('pos_user', JSON.stringify(state.user));
    enterApp();
  } catch (err) {
    errEl.textContent = err.message;
    errEl.hidden = false;
  }
});

document.getElementById('logoutBtn').addEventListener('click', () => {
  localStorage.removeItem('pos_token');
  localStorage.removeItem('pos_user');
  state.token = null; state.user = null;
  appShell.hidden = true;
  loginView.hidden = false;
});

function enterApp() {
  loginView.hidden = true;
  appShell.hidden = false;
  document.getElementById('userName').textContent = state.user.full_name;
  document.getElementById('userRole').textContent = state.user.role;

  // Hide nav items / buttons this role isn't allowed to see
  document.querySelectorAll('[data-role]').forEach((el) => {
    const allowed = el.dataset.role.split(',');
    el.style.display = allowed.includes(state.user.role) ? '' : 'none';
  });

  loadProducts();
  switchTab('checkout');
}

// Auto-login if a token is already stored
if (state.token && state.user) enterApp();

// =====================================================================
// TAB NAVIGATION
// =====================================================================
function switchTab(tab) {
  document.querySelectorAll('.nav-item').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.toggle('active', p.id === `tab-${tab}`));
  if (tab === 'inventory') loadInventory();
  if (tab === 'suppliers') { loadSuppliers(); loadPurchaseOrders(); }
  if (tab === 'reports') loadAllReports();
}
document.querySelectorAll('.nav-item').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

// =====================================================================
// CHECKOUT TAB
// =====================================================================
async function loadProducts() {
  try {
    state.products = await api('/products');
    renderProductGrid('');
  } catch (err) { console.error(err); }
}

function renderProductGrid(filter) {
  const grid = document.getElementById('productGrid');
  const f = filter.toLowerCase();
  const list = state.products.filter((p) =>
    p.name.toLowerCase().includes(f) || p.sku.toLowerCase().includes(f) || (p.barcode || '').includes(f)
  );
  grid.innerHTML = list.map((p) => `
    <button class="product-card ${p.quantity_in_stock <= 0 ? 'out-of-stock' : ''}" data-id="${p.id}">
      <span class="p-name">${p.name}</span>
      <span class="p-price">${money(p.selling_price)}</span>
      <span class="p-stock">${p.quantity_in_stock} in stock</span>
    </button>
  `).join('') || '<p class="muted small">No products match.</p>';

  grid.querySelectorAll('.product-card').forEach((card) => {
    card.addEventListener('click', () => {
      const product = state.products.find((p) => p.id === Number(card.dataset.id));
      if (product && product.quantity_in_stock > 0) addToCart(product);
    });
  });
}

document.getElementById('productSearch').addEventListener('input', (e) => renderProductGrid(e.target.value));

document.getElementById('barcodeInput').addEventListener('keydown', async (e) => {
  if (e.key !== 'Enter') return;
  const code = e.target.value.trim();
  e.target.value = '';
  if (!code) return;
  try {
    const product = await api(`/products/barcode/${encodeURIComponent(code)}`);
    addToCart(product);
  } catch (err) {
    showCheckoutError(err.message);
  }
});

function addToCart(product) {
  const existing = state.cart.find((l) => l.product_id === product.id);
  if (existing) {
    if (existing.quantity < product.quantity_in_stock) existing.quantity += 1;
  } else {
    state.cart.push({
      product_id: product.id, name: product.name,
      unit_price: Number(product.selling_price), quantity: 1, stock: product.quantity_in_stock,
    });
  }
  renderCart();
}

function renderCart() {
  const linesEl = document.getElementById('cartLines');
  if (state.cart.length === 0) {
    linesEl.innerHTML = '<p class="empty-cart muted">Cart is empty — add a product to begin.</p>';
  } else {
    linesEl.innerHTML = state.cart.map((l, i) => `
      <div class="receipt-line">
        <span class="line-name">${l.name}</span>
        <span class="line-qty-controls">
          <button data-i="${i}" data-d="-1">−</button>
          <span>${l.quantity}</span>
          <button data-i="${i}" data-d="1">+</button>
        </span>
        <span class="line-total">${money(l.unit_price * l.quantity)}</span>
        <button class="remove-line" data-remove="${i}">✕</button>
      </div>
    `).join('');

    linesEl.querySelectorAll('[data-d]').forEach((btn) => btn.addEventListener('click', () => {
      const line = state.cart[Number(btn.dataset.i)];
      const delta = Number(btn.dataset.d);
      if (delta > 0 && line.quantity >= line.stock) return; // don't exceed known stock
      line.quantity += delta;
      if (line.quantity <= 0) state.cart.splice(Number(btn.dataset.i), 1);
      renderCart();
    }));
    linesEl.querySelectorAll('[data-remove]').forEach((btn) => btn.addEventListener('click', () => {
      state.cart.splice(Number(btn.dataset.remove), 1);
      renderCart();
    }));
  }

  const subtotal = state.cart.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  document.getElementById('totalSubtotal').textContent = money(subtotal);
  document.getElementById('totalAmount').textContent = money(subtotal);
  document.getElementById('amountReceived').value = subtotal || '';
  updateChange();
}

document.querySelectorAll('.pay-method').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.pay-method').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.paymentMethod = btn.dataset.method;
    updateChange();
  });
});

document.getElementById('amountReceived').addEventListener('input', updateChange);

function updateChange() {
  const subtotal = state.cart.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const received = Number(document.getElementById('amountReceived').value) || 0;
  const row = document.getElementById('changeRow');
  if (state.paymentMethod === 'cash' && received > subtotal) {
    row.hidden = false;
    document.getElementById('changeAmount').textContent = money(received - subtotal);
  } else {
    row.hidden = true;
  }
}

function showCheckoutError(msg) {
  const el = document.getElementById('checkoutError');
  el.textContent = msg; el.hidden = false;
  setTimeout(() => { el.hidden = true; }, 6000);
}

document.getElementById('clearCartBtn').addEventListener('click', () => {
  state.cart = [];
  document.getElementById('promoCode').value = '';
  renderCart();
});

document.getElementById('completeSaleBtn').addEventListener('click', async () => {
  if (state.cart.length === 0) { showCheckoutError('Cart is empty.'); return; }

  const subtotal = state.cart.reduce((s, l) => s + l.unit_price * l.quantity, 0);
  const received = Number(document.getElementById('amountReceived').value) || 0;
  const promo = document.getElementById('promoCode').value.trim();

  // For non-cash methods we assume the exact amount is paid (cash supports overpayment/change)
  const payAmount = state.paymentMethod === 'cash' ? subtotal : (received || subtotal);
  if (state.paymentMethod === 'cash' && received < subtotal) {
    showCheckoutError('Amount received is less than the total.');
    return;
  }

  try {
    const result = await api('/sales/checkout', {
      method: 'POST',
      body: {
        items: state.cart.map((l) => ({ product_id: l.product_id, quantity: l.quantity })),
        payments: [{ method: state.paymentMethod, amount: payAmount }],
        promo_code: promo || undefined,
      },
    });
    showReceiptModal(result);
    state.cart = [];
    document.getElementById('promoCode').value = '';
    renderCart();
    loadProducts(); // refresh stock counts
  } catch (err) {
    showCheckoutError(err.message);
  }
});

function showReceiptModal(result) {
  document.getElementById('modalSaleNumber').textContent = result.sale_number;
  document.getElementById('modalLines').innerHTML = state.cart.map((l) => `
    <div class="receipt-line"><span class="line-name">${l.name} × ${l.quantity}</span><span class="line-total">${money(l.unit_price * l.quantity)}</span></div>
  `).join('');
  document.getElementById('modalDiscount').textContent = money(result.discount_total);
  document.getElementById('modalTotal').textContent = money(result.total_amount);
  document.getElementById('receiptModal').hidden = false;
}
document.getElementById('newSaleBtn').addEventListener('click', () => {
  document.getElementById('receiptModal').hidden = true;
  document.getElementById('barcodeInput').focus();
});

// =====================================================================
// INVENTORY TAB
// =====================================================================
async function loadInventory() {
  await loadProducts();
  renderProductsTable('');

  try {
    const low = await api('/products/alerts/low-stock');
    const expiring = await api('/products/alerts/expiring?days=14');
    renderAlertStrip(low, expiring);
  } catch { /* cashier role can't see alerts — that's fine, hide silently */ }
}

function renderProductsTable(filter) {
  const tbody = document.querySelector('#productsTable tbody');
  const f = filter.toLowerCase();
  const list = state.products.filter((p) => p.name.toLowerCase().includes(f) || p.sku.toLowerCase().includes(f));

  tbody.innerHTML = list.map((p) => {
    const low = p.quantity_in_stock <= p.reorder_level;
    const expiring = p.expiry_date && (new Date(p.expiry_date) - new Date()) / 86400000 <= 14;
    let badge = '<span class="badge badge-ok">OK</span>';
    if (expiring) badge = '<span class="badge badge-expiring">Expiring</span>';
    else if (low) badge = '<span class="badge badge-low">Low stock</span>';

    return `<tr>
      <td>${p.sku}</td><td>${p.name}</td>
      <td class="num">${money(p.cost_price)}</td><td class="num">${money(p.selling_price)}</td>
      <td class="num">${p.quantity_in_stock}</td><td class="num">${p.reorder_level}</td>
      <td>${p.expiry_date ? p.expiry_date.slice(0, 10) : '—'}</td>
      <td>${badge}</td>
    </tr>`;
  }).join('');
}
document.getElementById('inventorySearch').addEventListener('input', (e) => renderProductsTable(e.target.value));

function renderAlertStrip(low, expiring) {
  const el = document.getElementById('alertStrip');
  const chips = [];
  if (low.length) chips.push(`<div class="alert-chip">⚠ ${low.length} product(s) low on stock</div>`);
  if (expiring.length) chips.push(`<div class="alert-chip danger">⏰ ${expiring.length} product(s) expiring soon</div>`);
  el.innerHTML = chips.join('');
}

document.getElementById('addProductBtn').addEventListener('click', () => {
  document.getElementById('addProductForm').hidden = false;
});
document.getElementById('cancelProductBtn').addEventListener('click', () => {
  document.getElementById('addProductForm').hidden = true;
});
document.getElementById('saveProductBtn').addEventListener('click', async () => {
  try {
    await api('/products', {
      method: 'POST',
      body: {
        sku: document.getElementById('newSku').value,
        barcode: document.getElementById('newBarcode').value || undefined,
        name: document.getElementById('newName').value,
        cost_price: Number(document.getElementById('newCost').value),
        selling_price: Number(document.getElementById('newPrice').value),
        quantity_in_stock: Number(document.getElementById('newStock').value) || 0,
        reorder_level: Number(document.getElementById('newReorder').value) || 10,
        expiry_date: document.getElementById('newExpiry').value || undefined,
      },
    });
    document.getElementById('addProductForm').hidden = true;
    ['newSku','newBarcode','newName','newCost','newPrice','newStock','newReorder','newExpiry'].forEach((id) => document.getElementById(id).value = '');
    loadInventory();
  } catch (err) { alert(err.message); }
});

// =====================================================================
// SUPPLIERS & PURCHASE ORDERS TAB
// =====================================================================
async function loadSuppliers() {
  state.suppliers = await api('/suppliers');
  document.querySelector('#suppliersTable tbody').innerHTML = state.suppliers.map((s) => `
    <tr><td>${s.name}</td><td>${s.contact_person || '—'}</td><td>${s.phone || '—'}</td></tr>
  `).join('');

  document.getElementById('poSupplier').innerHTML = state.suppliers.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
  document.getElementById('poProduct').innerHTML = state.products.map((p) => `<option value="${p.id}">${p.name}</option>`).join('');
}

document.getElementById('addSupplierBtn').addEventListener('click', () => { document.getElementById('addSupplierForm').hidden = false; });
document.getElementById('cancelSupplierBtn').addEventListener('click', () => { document.getElementById('addSupplierForm').hidden = true; });
document.getElementById('saveSupplierBtn').addEventListener('click', async () => {
  try {
    await api('/suppliers', { method: 'POST', body: {
      name: document.getElementById('supName').value,
      contact_person: document.getElementById('supContact').value,
      phone: document.getElementById('supPhone').value,
    }});
    document.getElementById('addSupplierForm').hidden = true;
    loadSuppliers();
  } catch (err) { alert(err.message); }
});

async function loadPurchaseOrders() {
  const pos = await api('/suppliers/purchase-orders/all');
  document.querySelector('#poTable tbody').innerHTML = pos.map((po) => `
    <tr>
      <td>${po.po_number}</td><td>${po.supplier_name}</td><td>${po.status}</td>
      <td>${po.status !== 'received' ? `<button class="btn btn-ghost" data-receive="${po.id}">Receive</button>` : '—'}</td>
    </tr>
  `).join('');

  document.querySelectorAll('[data-receive]').forEach((btn) => {
    btn.addEventListener('click', () => receivePo(Number(btn.dataset.receive)));
  });
}

async function receivePo(poId) {
  try {
    const po = await api(`/suppliers/purchase-orders/${poId}`);
    const items = [];
    for (const line of po.items) {
      const remaining = line.quantity_ordered - line.quantity_received;
      if (remaining <= 0) continue;
      const qty = prompt(`Receive how many units of "${line.product_name}"? (ordered: ${line.quantity_ordered}, already received: ${line.quantity_received})`, remaining);
      if (qty === null) return; // cancelled
      items.push({ purchase_order_item_id: line.id, quantity_received: Number(qty) || 0 });
    }
    if (items.length === 0) return;
    await api(`/suppliers/purchase-orders/${poId}/receive`, { method: 'POST', body: { items } });
    loadPurchaseOrders();
    loadProducts();
  } catch (err) { alert(err.message); }
}

document.getElementById('addPoBtn').addEventListener('click', () => { document.getElementById('addPoForm').hidden = false; });
document.getElementById('cancelPoBtn').addEventListener('click', () => { document.getElementById('addPoForm').hidden = true; });
document.getElementById('savePoBtn').addEventListener('click', async () => {
  try {
    await api('/suppliers/purchase-orders', { method: 'POST', body: {
      supplier_id: Number(document.getElementById('poSupplier').value),
      items: [{
        product_id: Number(document.getElementById('poProduct').value),
        quantity_ordered: Number(document.getElementById('poQty').value),
        unit_cost: Number(document.getElementById('poCost').value),
      }],
    }});
    document.getElementById('addPoForm').hidden = true;
    loadPurchaseOrders();
  } catch (err) { alert(err.message); }
});

// =====================================================================
// REPORTS TAB
// =====================================================================
async function loadAllReports() {
  const period = document.getElementById('periodSelect').value;
  try {
    const sales = await api(`/reports/sales?period=${period}`);
    document.querySelector('#salesReportTable tbody').innerHTML = sales.map((r) => `
      <tr><td>${String(r.period_start).slice(0, 10)}</td><td class="num">${r.total_sales}</td><td class="num">${money(r.total_revenue)}</td></tr>
    `).join('') || '<tr><td colspan="3" class="muted">No sales yet.</td></tr>';

    const best = await api('/reports/best-selling?limit=8');
    const maxUnits = Math.max(1, ...best.map((b) => Number(b.units_sold)));
    document.getElementById('bestSellingBars').innerHTML = best.map((b) => `
      <div class="bar-row">
        <div class="bar-label"><span>${b.name}</span><span>${b.units_sold} sold</span></div>
        <div class="bar-track"><div class="bar-fill" style="width:${(b.units_sold / maxUnits) * 100}%"></div></div>
      </div>
    `).join('') || '<p class="muted small">No sales yet.</p>';

    const profit = await api('/reports/profit-margin');
    document.querySelector('#profitTable tbody').innerHTML = profit.map((p) => `
      <tr><td>${p.name}</td><td class="num">${p.units_sold}</td><td class="num">${money(p.revenue)}</td><td class="num">${money(p.profit)}</td></tr>
    `).join('') || '<tr><td colspan="4" class="muted">No sales yet.</td></tr>';

    const slow = await api('/reports/slow-moving?days=30');
    document.querySelector('#slowTable tbody').innerHTML = slow.map((s) => `
      <tr><td>${s.name}</td><td class="num">${s.quantity_in_stock}</td><td class="num">${s.units_sold_recently}</td></tr>
    `).join('') || '<tr><td colspan="3" class="muted">Nothing slow-moving 🎉</td></tr>';
  } catch (err) { console.error(err); }
}
document.getElementById('periodSelect').addEventListener('change', loadAllReports);
document.getElementById('downloadXlsxBtn').addEventListener('click', () => downloadFile('/reports/export/sales.xlsx', 'sales_report.xlsx'));
document.getElementById('downloadPdfBtn').addEventListener('click', () => downloadFile('/reports/export/sales.pdf', 'sales_report.pdf'));
