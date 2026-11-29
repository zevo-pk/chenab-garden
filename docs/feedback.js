const form = document.querySelector('#feedback-form');
const area = document.querySelector('#feedback-area');
const author = document.querySelector('#feedback-author');
const note = document.querySelector('#feedback-note');
const status = document.querySelector('#feedback-status');
const count = document.querySelector('#feedback-count');
const send = document.querySelector('#feedback-send');
const room = document.querySelector('#room');

const local = location.hostname === '127.0.0.1' || location.hostname === 'localhost';
const endpoint = local ? `http://${location.hostname}:8787/feedback` : form.dataset.endpoint;
const roomLabels = { 'West ensuite': 'West ensuite washroom', 'East ensuite': 'East ensuite washroom' };
let revision = '';
let chosen = false;
let pending;

function suggestArea() {
  if (!chosen && room.value && Array.from(area.options).some((option) => option.value === room.value)) {
    area.value = room.value;
  }
}

function setAreas(model) {
  const previous = area.value;
  revision = model.revision;
  area.length = 2;
  for (const { name } of model.rooms) {
    if (name !== 'Ground floor overview') {
      area.add(new Option(roomLabels[name] ?? name, name));
    }
  }
  const options = Array.from(area.options);
  area.value = options.some((option) => option.value === previous) ? previous : options[0].value;
  suggestArea();
}

async function loadAreas() {
  try {
    const response = await fetch('./revision.json', { cache: 'no-store' });
    if (!response.ok) return;
    const model = await response.json();
    if (!revision) setAreas(model);
  } catch {
    // Keep whole-project and other-area feedback available if the model cannot load.
  }
}

function showStatus(message, state = '') {
  status.textContent = message;
  status.dataset.state = state;
}

function updateCount() {
  count.textContent = `${note.value.length} / ${note.maxLength}`;
}

document.addEventListener('chenab-model-loaded', ({ detail }) => setAreas(detail));
area.addEventListener('change', () => { chosen = true; });
form.addEventListener('input', () => {
  if (!send.disabled) showStatus('');
});
room.addEventListener('change', suggestArea, { capture: true });
document.querySelector('.feedback-link').addEventListener('click', suggestArea);
note.addEventListener('input', updateCount);

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (send.disabled) return;
  const label = area.selectedOptions[0].text;
  const payload = { area: label, author: author.value.trim(), note: note.value.trim(), revision };
  if (!payload.author || !payload.note) {
    showStatus('Enter your name and a note before sending.', 'error');
    return;
  }

  const signature = JSON.stringify(payload);
  pending = pending?.signature === signature ? pending : { signature, id: crypto.randomUUID() };
  send.disabled = true;
  showStatus('Sending your note…');
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: pending.id, ...payload }),
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok || (await response.json()).saved !== true) throw new Error('Feedback was not saved');
    if (note.value.trim() === payload.note) note.value = '';
    updateCount();
    pending = undefined;
    showStatus(`Your note for ${label} was sent. Thank you!`, 'success');
  } catch {
    showStatus('Your note couldn’t be sent. It’s still here so you can try again.', 'error');
  } finally {
    send.disabled = false;
  }
});

send.disabled = false;
updateCount();
void loadAreas();
