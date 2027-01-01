import type { Variant } from "./fixture.js";
import { renderReview } from "./review-source.js";

export const FRONTEND_REQUIREMENTS = `R1. The list always belongs to the filter, text and page chosen last, also when answers arrive in another order. If a request for the list fails, the old list stays and the error is shown.
R2. Text from the server, such as titles, names, notes and errors, is shown exactly as it was sent, also when it holds characters such as < and &.
R3. A button that saves or returns cannot be pressed while its request is running. It can be pressed again when the request ends, also when it fails.
R4. When the server refuses a note, the text the user typed stays in the field and the error is shown. The field is cleared only after the note is saved.
R5. A due date is shown as the calendar day that the server sent, in every time zone. A loan is late from the day after its due date.
R6. A new search text or filter starts again at page 1.
R7. "Return selected" returns only loans that are selected and in the list on the screen at that moment.
R8. While "Refresh every 30 seconds" is on, the page asks for the list once every 30 seconds. While it is off, the page does not refresh on its own.`;

export const FRONTEND_TEMPLATE = String.raw`// The loans page of a library desk. The server sends:
// GET  /api/loans?text=&filter=&page=  { items: [{ id, title, member, due, notes: [text] }], pages }
// POST /api/returns                    { ids: [id] }
// POST /api/loans/:id/notes            { text }
// A refused request has a status of 400 or more and a body { error }.
// due is a day such as '2027-03-01'.
const REFRESH_MS = 30000;

const state = { text: '', filter: 'all', page: 1, pages: 1, items: [], selected: new Set(), openNotes: null };
let timer = null;
let lastRequest = 0;
const noteForms = new Map();

const find = selector => document.querySelector(selector);

function element(tag, text, attributes = {}) {
  const node = document.createElement(tag);
  node.textContent = text;
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

async function request(path, body) {
  const response = await fetch(path, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

const showMessage = text => { find('#message').textContent = text; };

//(R3
// Runs an action of a button, and keeps the button off while the action runs.
async function whileOff(button, action) {
  button.disabled = true;
  //<R3
  try {
    await action();
  } catch (error) {
    showMessage(error.message);
  } finally {
    button.disabled = false;
  }
  //|
  try {
    await action();
    button.disabled = false;
  } catch (error) {
    showMessage(error.message);
  }
  //>
}
//)

//(R5
function parseDay(day) {
  //<R5
  const [year, month, date] = day.split('-').map(Number);
  return new Date(year, month - 1, date);
  //|
  return new Date(day);
  //>
}

const showDay = day => parseDay(day).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });

function isLate(due) {
  const now = new Date();
  return parseDay(due) < new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
//)

//(R1 R7
async function load() {
  const mine = ++lastRequest;
  const query = new URLSearchParams({ text: state.text, filter: state.filter, page: state.page });
  let data;
  try {
    data = await request('/api/loans?' + query);
  } catch (error) {
    if (mine === lastRequest) showMessage(error.message);
    return;
  }
  //<R1
  if (mine !== lastRequest) return;
  //|
  //>
  const pages = Math.max(1, data.pages);
  if (state.page > pages) {
    // The last page can disappear when loans are returned.
    state.page = pages;
    return load();
  }
  state.items = data.items;
  state.pages = pages;
  //<R7
  const shown = new Set(data.items.map(item => item.id));
  state.selected = new Set([...state.selected].filter(id => shown.has(id)));
  //|
  //>
  render();
}
//)

//(R2
function noteList(item) {
  const list = document.createElement('ul');
  for (const note of item.notes) {
    //<R2
    list.append(element('li', note));
    //|
    list.insertAdjacentHTML('beforeend', '<li>' + note + '</li>');
    //>
  }
  return list;
}
//)

//(R3 R4
// Each loan keeps one form, so that a new drawing of the list keeps the text and the button.
function noteForm(item) {
  if (noteForms.has(item.id)) return noteForms.get(item.id);
  const form = document.createElement('form');
  const field = element('textarea', '', { 'aria-label': 'Note for ' + item.title });
  const save = element('button', 'Save note');
  form.append(field, save);
  form.addEventListener('submit', event => {
    event.preventDefault();
    const text = field.value.trim();
    if (!text) return showMessage('Enter a note');
    whileOff(save, async () => {
      //<R4
      await request('/api/loans/' + item.id + '/notes', { text });
      field.value = '';
      //|
      field.value = '';
      await request('/api/loans/' + item.id + '/notes', { text });
      //>
      showMessage('Note saved');
      load();
    });
  });
  noteForms.set(item.id, form);
  return form;
}
//)

//(R7
function row(item) {
  const line = element('li', '', { 'data-id': item.id });
  const box = element('input', '', { type: 'checkbox', 'aria-label': 'Select ' + item.title });
  box.checked = state.selected.has(item.id);
  box.addEventListener('change', () => {
    if (box.checked) state.selected.add(item.id);
    else state.selected.delete(item.id);
    showSelected();
  });
  const due = element('span', 'Due ' + showDay(item.due) + (isLate(item.due) ? ' (late)' : ''));
  const toggle = element('button', 'Notes (' + item.notes.length + ')', { type: 'button' });
  toggle.addEventListener('click', () => {
    state.openNotes = state.openNotes === item.id ? null : item.id;
    render();
  });
  line.append(box, element('strong', item.title), ' ', element('span', item.member), ' ', due, ' ', toggle);
  if (state.openNotes === item.id) line.append(noteList(item), noteForm(item));
  return line;
}
//)

//(R7
function showSelected() {
  find('#return').textContent = 'Return selected (' + state.selected.size + ')';
}
//)

function render() {
  find('#loans').replaceChildren(...state.items.map(row));
  find('#page').textContent = 'Page ' + state.page + ' of ' + state.pages;
  find('#previous').disabled = state.page <= 1;
  find('#next').disabled = state.page >= state.pages;
  showSelected();
}

//(R7
async function returnSelected() {
  if (!state.selected.size) return showMessage('Select a loan first');
  const ids = [...state.selected];
  await request('/api/returns', { ids });
  state.items = state.items.filter(item => !ids.includes(item.id));
  for (const id of ids) state.selected.delete(id);
  render();
  showMessage('Returned');
  load();
}
//)

//(R8
function setRefresh(on) {
  //<R8
  clearInterval(timer);
  timer = on ? setInterval(load, REFRESH_MS) : null;
  //|
  if (on) timer = setInterval(load, REFRESH_MS);
  else clearInterval(timer);
  //>
}

// The browser can bring the check box back as it was, after a reload or the Back button.
window.addEventListener('pageshow', () => setRefresh(find('#refresh').checked));
find('#refresh').addEventListener('change', event => setRefresh(event.target.checked));
//)

//(R6
find('#search').addEventListener('submit', event => {
  event.preventDefault();
  state.text = find('#text').value.trim();
  state.page = 1;
  load();
});
find('#filter').addEventListener('change', event => {
  state.filter = event.target.value;
  //<R6
  state.page = 1;
  //|
  //>
  load();
});
//)
find('#previous').addEventListener('click', () => { state.page = Math.max(1, state.page - 1); load(); });
find('#next').addEventListener('click', () => { state.page = Math.min(state.pages, state.page + 1); load(); });
find('#return').addEventListener('click', event => whileOff(event.currentTarget, returnSelected));
load();
`;

// The page around the code. The agent gets it in the task text, and the unit tests run the code in it.
export const FRONTEND_HTML = `<form id="search"><input id="text" aria-label="Text" autocomplete="off"><button>Search</button></form>
<select id="filter" aria-label="Filter" autocomplete="off"><option value="all">All</option><option value="late">Late</option></select>
<label><input id="refresh" type="checkbox"> Refresh every 30 seconds</label>
<p id="message" role="status"></p>
<ul id="loans"></ul>
<button id="previous" type="button">Previous</button> <span id="page"></span> <button id="next" type="button">Next</button>
<button id="return" type="button">Return selected (0)</button>
<script type="module" src="page.js"></script>`;

export const frontendReview = (variant: Variant, active?: readonly string[]) => renderReview(FRONTEND_TEMPLATE, variant, active);
