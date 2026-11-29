const panel = document.querySelector('#discussion');
const link = document.querySelector('.discussion-link');
const controls = document.querySelector('#model-controls');
const toggleBack = document.querySelector('#discussion-close');
const filter = document.querySelector('#discussion-filter');
const log = document.querySelector('#discussion-log');
const list = document.querySelector('#discussion-messages');
const empty = document.querySelector('#discussion-empty');
const earlier = document.querySelector('#discussion-earlier');
const latest = document.querySelector('#discussion-latest');
const form = document.querySelector('#discussion-form');
const area = document.querySelector('#discussion-area');
const author = document.querySelector('#discussion-author');
const note = document.querySelector('#discussion-note');
const status = document.querySelector('#discussion-status');
const send = document.querySelector('#discussion-send');
const room = document.querySelector('#room');
const dialog = document.querySelector('#discussion-delete');
const deleteForm = document.querySelector('#discussion-delete-form');
const pin = document.querySelector('#discussion-pin');
const deleteStatus = document.querySelector('#discussion-delete-status');
const cancelDelete = document.querySelector('#discussion-delete-cancel');
const confirmDelete = document.querySelector('#discussion-delete-send');

const local = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const endpoint = local ? 'http://' + location.hostname + ':8787/discussion' : form.dataset.endpoint;
const roomLabels = { 'West ensuite': 'West ensuite washroom', 'East ensuite': 'East ensuite washroom' };
const messageTime = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Karachi',
});
let revision = '';
let chosen = false;
let pending;
let cursor = null;
let earlierCursor = null;
let requestNumber = 0;
let refreshing = false;
let rendered = '';
let deleting = null;

function setStatus(element, message, error = false) {
  element.textContent = message;
  element.dataset.state = error ? 'error' : '';
}

async function request(method, url = endpoint, payload) {
  const response = await fetch(url, {
    method,
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
    ...(payload && {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || 'The discussion could not be reached.');
  return result;
}

function suggestArea() {
  if (!chosen && room.value && Array.from(area.options).some((option) => option.value === room.value)) {
    area.value = room.value;
  }
}

function setAreas(model) {
  revision = model.revision;
  const selectedArea = area.value;
  const selectedFilter = filter.value;
  area.length = 2;
  filter.length = 3;
  for (const { name } of model.rooms) {
    if (name === 'Ground floor overview') continue;
    const label = roomLabels[name] ?? name;
    area.add(new Option(label, name));
    filter.add(new Option(label, label));
  }
  if (Array.from(area.options).some((option) => option.value === selectedArea)) area.value = selectedArea;
  if (Array.from(filter.options).some((option) => option.value === selectedFilter)) filter.value = selectedFilter;
  suggestArea();
}

async function loadAreas() {
  try {
    const response = await fetch('./revision.json', { cache: 'no-store' });
    if (!response.ok) return;
    const model = await response.json();
    if (!revision) setAreas(model);
  } catch {
    // General discussion remains available while the model loads.
  }
}

function messageRow(message) {
  const row = document.createElement('li');
  row.className = 'discussion-message';
  row.innerHTML = '<div class="discussion-message-header"><strong></strong><time></time>'
    + '<button type="button" class="discussion-delete-button">Delete</button></div>'
    + '<span class="discussion-message-area"></span><p></p>';
  row.querySelector('strong').textContent = message.author;
  const time = row.querySelector('time');
  time.dateTime = message.created_at;
  time.textContent = messageTime.format(new Date(message.created_at));
  const button = row.querySelector('button');
  button.dataset.seq = String(message.seq);
  button.setAttribute('aria-label', 'Delete message by ' + message.author);
  row.querySelector('.discussion-message-area').textContent = message.area;
  row.querySelector('p').textContent = message.note;
  return row;
}

async function refreshMessages(scrollEnd = false) {
  const serial = ++requestNumber;
  refreshing = true;
  earlier.disabled = latest.disabled = true;
  const url = new URL(endpoint);
  if (filter.value) url.searchParams.set('area', filter.value);
  if (cursor !== null) url.searchParams.set('before', cursor);
  try {
    const result = await request('GET', url);
    if (serial !== requestNumber) return;
    earlierCursor = result.before;
    earlier.hidden = earlierCursor === null;
    latest.hidden = cursor === null;
    const data = JSON.stringify(result.messages);
    if (data !== rendered) {
      const nearEnd = log.scrollHeight - log.clientHeight - log.scrollTop < 40;
      list.replaceChildren(...result.messages.map(messageRow));
      if (scrollEnd || nearEnd) log.scrollTop = log.scrollHeight;
      rendered = data;
    }
    empty.textContent = result.messages.length ? '' : 'No messages yet for this view.';
    empty.hidden = result.messages.length > 0;
  } catch {
    if (serial !== requestNumber) return;
    empty.hidden = false;
    empty.textContent = 'Messages couldn’t load. They’ll refresh shortly.';
  } finally {
    if (serial === requestNumber) {
      refreshing = false;
      earlier.disabled = latest.disabled = false;
    }
  }
}

function showPanel(scroll = false) {
  const open = location.hash === '#discussion' || location.hash === '#feedback';
  const wasHidden = panel.hidden;
  panel.hidden = !open;
  controls.hidden = open;
  panel.parentElement.classList.toggle('discussion-open', open);
  if (!open) return;
  if (wasHidden) void refreshMessages(true);
  suggestArea();
  if (scroll) {
    panel.scrollIntoView({ block: 'nearest' });
    document.querySelector('#discussion-heading').focus({ preventScroll: true });
  }
}

document.addEventListener('chenab-model-loaded', ({ detail }) => setAreas(detail));
room.addEventListener('change', suggestArea, { capture: true });
area.addEventListener('change', () => { chosen = true; });
form.addEventListener('input', () => {
  if (!send.disabled) setStatus(status, '');
});
link.addEventListener('click', (event) => {
  event.preventDefault();
  if (location.hash !== '#discussion') history.pushState(null, '', '#discussion');
  showPanel(true);
});
toggleBack.addEventListener('click', () => {
  history.replaceState(null, '', location.pathname + location.search);
  showPanel();
  link.focus();
});
window.addEventListener('hashchange', () => showPanel(true));
filter.addEventListener('change', () => {
  cursor = null;
  void refreshMessages(true);
});
earlier.addEventListener('click', () => {
  cursor = earlierCursor;
  void refreshMessages();
});
latest.addEventListener('click', () => {
  cursor = null;
  void refreshMessages(true);
});
setInterval(() => {
  if (!panel.hidden && !document.hidden && !refreshing) void refreshMessages();
}, 15000);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (send.disabled) return;
  const label = area.selectedOptions[0].text;
  const payload = { area: label, author: author.value.trim(), note: note.value.trim(), revision };
  if (!payload.author || !payload.note) {
    setStatus(status, 'Enter your name and a message.', true);
    return;
  }

  const signature = JSON.stringify(payload);
  pending = pending?.signature === signature ? pending : { signature, id: crypto.randomUUID() };
  send.disabled = true;
  setStatus(status, 'Posting…');
  try {
    const result = await request('POST', endpoint, { id: pending.id, ...payload });
    if (!result.saved) throw new Error('Message was not saved');
    if (note.value.trim() === payload.note) note.value = '';
    pending = undefined;
    if (filter.value && filter.value !== label) filter.value = '';
    cursor = null;
    setStatus(status, 'Message posted.');
    void refreshMessages(true);
  } catch {
    setStatus(status, 'Your message couldn’t be posted. It’s still here so you can try again.', true);
  } finally {
    send.disabled = false;
  }
});

list.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-seq]');
  if (!button) return;
  deleting = Number(button.dataset.seq);
  pin.value = '';
  setStatus(deleteStatus, '');
  dialog.showModal();
  pin.focus();
});
cancelDelete.addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', (event) => {
  if (confirmDelete.disabled) event.preventDefault();
});
dialog.addEventListener('close', () => {
  pin.value = '';
  deleting = null;
});
deleteForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (confirmDelete.disabled || deleting === null) return;
  confirmDelete.disabled = cancelDelete.disabled = true;
  setStatus(deleteStatus, 'Deleting…');
  try {
    const result = await request('DELETE', endpoint, { seq: deleting, pin: pin.value });
    if (!result.deleted) throw new Error('Message could not be deleted.');
    dialog.close();
    setStatus(status, 'Message deleted.');
    void refreshMessages();
  } catch (error) {
    setStatus(deleteStatus, error.message, true);
    pin.select();
  } finally {
    confirmDelete.disabled = cancelDelete.disabled = false;
  }
});

send.disabled = false;
void loadAreas();
showPanel(Boolean(location.hash));
