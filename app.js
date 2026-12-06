"use strict";

/* Application state kept in one place. */
const state = {
  config: null,
  client: null,
  categories: [],
  tasks: [],
  filters: { categoryId: "", completed: "" },
  editingTaskId: null,
  isBusy: false,
};

/* Cached DOM elements matching the required HTML ids. */
const elements = {
  statusMessage: document.getElementById("status-message"),
  formHeading: document.getElementById("form-heading"),
  taskForm: document.getElementById("task-form"),
  taskTitle: document.getElementById("task-title"),
  taskDescription: document.getElementById("task-description"),
  taskCategory: document.getElementById("task-category"),
  taskSubmit: document.getElementById("task-submit"),
  cancelEdit: document.getElementById("cancel-edit"),

  categoryForm: document.getElementById("category-form"),
  categoryName: document.getElementById("category-name"),
  categorySubmit: document.getElementById("category-submit"),
  categoryList: document.getElementById("category-list"),
  categorySummary: document.getElementById("category-summary"),

  filterCategory: document.getElementById("filter-category"),
  filterStatus: document.getElementById("filter-status"),
  clearFilters: document.getElementById("clear-filters"),
  refreshTasks: document.getElementById("refresh-tasks"),
  taskList: document.getElementById("task-list"),
  taskSummary: document.getElementById("task-summary"),
  emptyState: document.getElementById("empty-state"),
};

/* ------------------------------------------------------------------ */
/* UI helpers                                                          */
/* ------------------------------------------------------------------ */

function setStatus(message, type = "info") {
  const el = elements.statusMessage;
  el.textContent = message;
  el.className = `status-message is-${type}`;
  el.hidden = false;

  if (type === "error") {
    el.setAttribute("role", "alert");
    el.setAttribute("aria-live", "assertive");
  } else {
    el.setAttribute("role", "status");
    el.setAttribute("aria-live", "polite");
  }
}

function markFormsBusy(busy) {
  elements.taskForm
    .querySelectorAll("input, textarea, select, button")
    .forEach((field) => {
      field.disabled = busy;
    });
  elements.categoryForm
    .querySelectorAll("input, button")
    .forEach((field) => {
      field.disabled = busy;
    });
  elements.refreshTasks.disabled = busy;
  elements.clearFilters.disabled = busy;
  elements.filterCategory.disabled = busy;
  elements.filterStatus.disabled = busy;
}

function categoryNameForTask(task) {
  const embedded =
    task.categories && typeof task.categories === "object"
      ? task.categories.name
      : null;

  if (embedded) return String(embedded);

  const found = state.categories.find(
    (category) => String(category.id) === String(task.category_id)
  );
  return found ? String(found.name) : "Uncategorized";
}

/* ------------------------------------------------------------------ */
/* Supabase REST helpers                                               */
/* ------------------------------------------------------------------ */

async function fetchCategories() {
  const client = state.client;
  const query = "select=*&order=name.asc";
  const rows = await client.select(client.categoriesTable, query);
  return Array.isArray(rows) ? rows : [];
}

async function fetchTasks() {
  const client = state.client;
  const params = ["select=*,categories(name)", "order=id.asc"];

  if (state.filters.categoryId) {
    params.push(`category_id=eq.${encodeURIComponent(state.filters.categoryId)}`);
  }
  if (state.filters.completed !== "") {
    params.push(`completed=eq.${encodeURIComponent(state.filters.completed)}`);
  }

  const rows = await client.select(client.tasksTable, params.join("&"));
  return Array.isArray(rows) ? rows : [];
}

async function createTask(payload) {
  const client = state.client;
  const rows = await client.post(client.tasksTable, payload);
  return Array.isArray(rows) ? rows[0] : rows;
}

async function updateTask(id, updates) {
  const client = state.client;
  const query = `id=eq.${encodeURIComponent(id)}`;
  const rows = await client.patch(client.tasksTable, query, updates);
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error(`Could not update task #${id}. Check the RLS update policy.`);
  }
  return rows[0];
}

async function deleteTask(id) {
  const client = state.client;
  const query = `id=eq.${encodeURIComponent(id)}`;
  await client.remove(client.tasksTable, query);
}

async function createCategory(name) {
  const client = state.client;
  const rows = await client.post(client.categoriesTable, { name });
  return Array.isArray(rows) ? rows[0] : rows;
}

/* ------------------------------------------------------------------ */
/* Rendering                                                           */
/* ------------------------------------------------------------------ */

function renderCategories() {
  const nodes = state.categories.map((category) => {
    const li = document.createElement("li");
    li.className = "category-chip";
    li.dataset.id = String(category.id);

    const dot = document.createElement("span");
    dot.className = "category-dot";
    dot.setAttribute("aria-hidden", "true");

    const text = document.createElement("span");
    text.className = "category-name";
    text.textContent = category.name;

    li.append(dot, text);
    return li;
  });

  elements.categoryList.replaceChildren(...nodes);

  const count = state.categories.length;
  elements.categorySummary.textContent =
    count === 1 ? "1 category" : `${count} categories`;

  if (nodes.length === 0) {
    const empty = document.createElement("p");
    empty.className = "empty-state compact";
    empty.textContent = "No categories yet. Add your first category above.";
    elements.categoryList.replaceChildren(empty);
  }
}

function buildCategoryOptions(categories, placeholderText) {
  const fragment = document.createDocumentFragment();

  if (placeholderText) {
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = placeholderText;
    fragment.append(placeholder);
  }

  for (const category of categories) {
    const option = document.createElement("option");
    option.value = String(category.id);
    option.textContent = category.name;
    fragment.append(option);
  }

  return fragment;
}

function renderCategoryControls() {
  const activeValue = elements.taskCategory.value;

  elements.taskCategory.replaceChildren(
    buildCategoryOptions(state.categories, "Select a category")
  );

  if (activeValue && !elements.taskCategory.querySelector(`option[value="${activeValue}"]`)) {
    elements.taskCategory.value = "";
  } else {
    elements.taskCategory.value = activeValue;
  }

  const filterValue = elements.filterCategory.value;
  elements.filterCategory.replaceChildren(
    buildCategoryOptions(state.categories, "All categories")
  );
  elements.filterCategory.value = filterValue;

  const hasCategories = state.categories.length > 0;
  elements.taskCategory.disabled = !hasCategories;
  elements.taskSubmit.disabled = !hasCategories || state.isBusy;
}

function getTaskStatusLabel(task) {
  return task.completed ? "Completed" : "Pending";
}

function createTaskElement(task) {
  const isCompleted = Boolean(task.completed);
  const taskId = String(task.id);
  const titleText = task.title || "Untitled task";
  const descriptionText = task.description ? String(task.description).trim() : "";

  const li = document.createElement("li");
  li.className = isCompleted ? "task-item is-completed" : "task-item";
  li.dataset.id = taskId;
  li.dataset.completed = String(isCompleted);

  const header = document.createElement("div");
  header.className = "task-item-header";

  const titleEl = document.createElement("h3");
  titleEl.className = "task-title";
  titleEl.textContent = titleText;

  header.append(titleEl);
  li.append(header);

  const meta = document.createElement("div");
  meta.className = "task-meta";

  const statusBadge = document.createElement("span");
  statusBadge.className = "task-status";
  statusBadge.textContent = getTaskStatusLabel(task);

  const categoryBadge = document.createElement("span");
  categoryBadge.className = "task-category-badge";
  const categoryDot = document.createElement("span");
  categoryDot.className = "category-dot";
  categoryDot.setAttribute("aria-hidden", "true");
  categoryBadge.append(categoryDot, document.createTextNode(categoryNameForTask(task)));

  meta.append(statusBadge, categoryBadge);
  li.append(meta);

  const descEl = document.createElement("p");
  if (descriptionText) {
    descEl.className = "task-description";
    descEl.textContent = descriptionText;
  } else {
    descEl.className = "task-description is-empty";
    descEl.textContent = "No description provided.";
  }
  li.append(descEl);

  const actions = document.createElement("div");
  actions.className = "task-actions";

  const toggleBtn = document.createElement("button");
  toggleBtn.type = "button";
  toggleBtn.className = "toggle-task";
  toggleBtn.dataset.action = "toggle";
  toggleBtn.setAttribute("aria-pressed", String(isCompleted));
  toggleBtn.textContent = isCompleted ? "Mark Incomplete" : "Mark Complete";
  toggleBtn.setAttribute("aria-label", `${toggleBtn.textContent}: ${titleText}`);

  const editBtn = document.createElement("button");
  editBtn.type = "button";
  editBtn.className = "edit-task";
  editBtn.dataset.action = "edit";
  editBtn.textContent = "Edit";
  editBtn.setAttribute("aria-label", `Edit: ${titleText}`);

  const deleteBtn = document.createElement("button");
  deleteBtn.type = "button";
  deleteBtn.className = "delete-task";
  deleteBtn.dataset.action = "delete";
  deleteBtn.textContent = "Delete";
  deleteBtn.setAttribute("aria-label", `Delete: ${titleText}`);

  actions.append(toggleBtn, editBtn, deleteBtn);
  li.append(actions);

  return li;
}

function renderTasks() {
  const sorted =
    typeof state.tasks.toSorted === "function"
      ? state.tasks.toSorted((a, b) => Number(a.id) - Number(b.id))
      : [...state.tasks].sort((a, b) => Number(a.id) - Number(b.id));

  const nodes = sorted.map(createTaskElement);
  elements.taskList.replaceChildren(...nodes);

  const total = sorted.length;
  const completed = sorted.filter((task) => task.completed).length;
  const label = total === 1 ? "task" : "tasks";
  elements.taskSummary.textContent = `${total} ${label} (${completed} completed)`;

  const filtered =
    state.filters.categoryId !== "" || state.filters.completed !== "";

  if (total === 0) {
    elements.emptyState.textContent = filtered
      ? "No tasks match the selected filters."
      : "No tasks found. Add your first task using the form above.";
    elements.emptyState.hidden = false;
  } else {
    elements.emptyState.hidden = true;
  }
}

/* ------------------------------------------------------------------ */
/* Data loading                                                        */
/* ------------------------------------------------------------------ */

async function loadData({ announce = true } = {}) {
  setStatus("Loading categories and tasks...", "loading");
  elements.refreshTasks.disabled = true;

  try {
    const [categories, tasks] = await Promise.all([
      fetchCategories(),
      fetchTasks(),
    ]);

    state.categories = categories;
    state.tasks = tasks;

    renderCategories();
    renderCategoryControls();
    renderTasks();

    if (announce) {
      setStatus(
        `Loaded ${tasks.length} task(s) and ${categories.length} category(ies) from Supabase.`,
        "success"
      );
    }
  } catch (error) {
    setStatus(error.message, "error");
    renderCategories();
    renderCategoryControls();
    renderTasks();
  } finally {
    elements.refreshTasks.disabled = false;
    elements.filterCategory.disabled = false;
    elements.filterStatus.disabled = false;
    elements.clearFilters.disabled = false;
  }
}

async function refreshTasks({ showSuccess = true } = {}) {
  setStatus("Refreshing tasks from Supabase...", "loading");
  elements.refreshTasks.disabled = true;

  try {
    state.tasks = await fetchTasks();
    renderTasks();
    if (showSuccess) {
      setStatus("Tasks refreshed.", "success");
    }
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    elements.refreshTasks.disabled = false;
  }
}

/* ------------------------------------------------------------------ */
/* Edit mode                                                           */
/* ------------------------------------------------------------------ */

function enterEditMode(task) {
  state.editingTaskId = task.id;
  elements.formHeading.textContent = `Edit Task #${task.id}`;
  elements.taskTitle.value = task.title ?? "";
  elements.taskDescription.value = task.description ?? "";
  elements.taskCategory.value = task.category_id != null ? String(task.category_id) : "";
  elements.taskTitle.setCustomValidity("");
  elements.taskTitle.removeAttribute("aria-invalid");
  elements.taskSubmit.textContent = "Save Changes";
  elements.cancelEdit.hidden = false;
  elements.taskTitle.focus();
  elements.taskForm.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function exitEditMode() {
  state.editingTaskId = null;
  elements.formHeading.textContent = "Add a Task";
  elements.taskForm.reset();
  elements.taskTitle.setCustomValidity("");
  elements.taskTitle.removeAttribute("aria-invalid");
  elements.taskSubmit.textContent = "Add Task";
  elements.cancelEdit.hidden = true;
}

/* ------------------------------------------------------------------ */
/* Event handlers                                                      */
/* ------------------------------------------------------------------ */

async function handleTaskSubmit(event) {
  event.preventDefault();
  if (state.isBusy) return;

  const title = elements.taskTitle.value.trim();
  const description = elements.taskDescription.value.trim();
  const categoryId = elements.taskCategory.value;

  if (!title) {
    elements.taskTitle.setAttribute("aria-invalid", "true");
    elements.taskTitle.setCustomValidity("Please enter a task title.");
    elements.taskTitle.reportValidity();
    setStatus("Task title is required.", "error");
    return;
  }

  if (!categoryId) {
    elements.taskCategory.setCustomValidity("Please choose a category.");
    elements.taskCategory.reportValidity();
    setStatus("Please choose a category for the task.", "error");
    return;
  }

  elements.taskTitle.setCustomValidity("");
  elements.taskTitle.removeAttribute("aria-invalid");
  elements.taskCategory.setCustomValidity("");

  state.isBusy = true;
  elements.taskSubmit.disabled = true;
  elements.cancelEdit.disabled = true;

  const payload = {
    title,
    description: description || null,
    category_id: Number(categoryId),
  };

  try {
    if (state.editingTaskId !== null) {
      setStatus(`Updating task #${state.editingTaskId}...`, "loading");
      await updateTask(state.editingTaskId, payload);
      exitEditMode();
      await refreshTasks({ showSuccess: false });
      setStatus(`Task "${title}" updated.`, "success");
    } else {
      setStatus("Adding new task...", "loading");
      const created = await createTask({ ...payload, completed: false });
      elements.taskForm.reset();
      elements.taskCategory.value = categoryId;
      await refreshTasks({ showSuccess: false });

      const visible = state.tasks.some(
        (task) => String(task.id) === String(created.id)
      );
      if (!visible) {
        setStatus(
          `Task "${created.title}" added but hidden by the current filters.`,
          "success"
        );
      } else {
        setStatus(`Task "${created.title}" added.`, "success");
      }
    }
  } catch (error) {
    setStatus(error.message, "error");
  } finally {
    state.isBusy = false;
    renderCategoryControls();
    elements.taskSubmit.disabled = false;
    elements.cancelEdit.disabled = false;
  }
}

async function handleTaskListClick(event) {
  const button = event.target.closest("button[data-action]");
  if (!button) return;

  const taskItem = button.closest(".task-item");
  if (!taskItem) return;

  const taskId = taskItem.dataset.id;
  const action = button.dataset.action;
  if (!taskId || !action) return;

  if (action === "toggle") {
    button.disabled = true;
    const currentCompleted = taskItem.dataset.completed === "true";
    setStatus(`Updating status for task #${taskId}...`, "loading");

    try {
      await updateTask(taskId, { completed: !currentCompleted });
      await refreshTasks({ showSuccess: false });
      setStatus("Task status updated.", "success");
    } catch (error) {
      setStatus(error.message, "error");
      button.disabled = false;
    }
    return;
  }

  if (action === "edit") {
    const task = state.tasks.find(
      (item) => String(item.id) === String(taskId)
    );
    if (!task) {
      setStatus(`Task #${taskId} could not be found for editing.`, "error");
      return;
    }
    enterEditMode(task);
    setStatus(`Editing task "${task.title}".`, "info");
    return;
  }

  if (action === "delete") {
    const task = state.tasks.find(
      (item) => String(item.id) === String(taskId)
    );
    const label = task ? `"${task.title}"` : `#${taskId}`;

    if (!window.confirm(`Delete task ${label}? This cannot be undone.`)) {
      return;
    }

    button.disabled = true;
    setStatus(`Deleting task #${taskId}...`, "loading");

    try {
      await deleteTask(taskId);
      if (String(state.editingTaskId) === String(taskId)) {
        exitEditMode();
      }
      await refreshTasks({ showSuccess: false });
      setStatus(`Task #${taskId} deleted.`, "success");
    } catch (error) {
      setStatus(error.message, "error");
      button.disabled = false;
    }
  }
}

async function handleCategorySubmit(event) {
  event.preventDefault();
  if (state.isBusy) return;

  const name = elements.categoryName.value.trim();
  if (!name) {
    elements.categoryName.setCustomValidity("Please enter a category name.");
    elements.categoryName.reportValidity();
    setStatus("Category name is required.", "error");
    return;
  }

  elements.categoryName.setCustomValidity("");
  state.isBusy = true;
  elements.categorySubmit.disabled = true;

  try {
    const created = await createCategory(name);
    state.categories = [...state.categories, created];
    state.categories.sort((a, b) =>
      String(a.name).localeCompare(String(b.name), undefined, { sensitivity: "base" })
    );
    elements.categoryForm.reset();
    renderCategories();
    renderCategoryControls();
    setStatus(`Category "${created.name}" added.`, "success");
  } catch (error) {
    if (error.status === 409) {
      setStatus(`A category named "${name}" already exists.`, "error");
    } else {
      setStatus(error.message, "error");
    }
  } finally {
    state.isBusy = false;
    elements.categorySubmit.disabled = false;
    renderCategoryControls();
    elements.categoryName.focus();
  }
}

function handleFilterChange() {
  state.filters.categoryId = elements.filterCategory.value;
  state.filters.completed = elements.filterStatus.value;
  refreshTasks({ showSuccess: false });
}

function handleClearFilters() {
  elements.filterCategory.value = "";
  elements.filterStatus.value = "";
  state.filters.categoryId = "";
  state.filters.completed = "";
  refreshTasks({ showSuccess: false });
}

/* ------------------------------------------------------------------ */
/* Initialisation                                                      */
/* ------------------------------------------------------------------ */

function bindEvents() {
  elements.taskForm.addEventListener("submit", handleTaskSubmit);
  elements.cancelEdit.addEventListener("click", () => {
    exitEditMode();
    setStatus("Edit cancelled.", "info");
  });
  elements.categoryForm.addEventListener("submit", handleCategorySubmit);
  elements.taskList.addEventListener("click", handleTaskListClick);
  elements.refreshTasks.addEventListener("click", () => {
    refreshTasks({ showSuccess: true });
  });
  elements.filterCategory.addEventListener("change", handleFilterChange);
  elements.filterStatus.addEventListener("change", handleFilterChange);
  elements.clearFilters.addEventListener("click", handleClearFilters);

  elements.taskTitle.addEventListener("input", () => {
    elements.taskTitle.setCustomValidity("");
    if (elements.taskTitle.value.trim()) {
      elements.taskTitle.removeAttribute("aria-invalid");
    }
  });
  elements.taskCategory.addEventListener("change", () => {
    elements.taskCategory.setCustomValidity("");
  });
  elements.categoryName.addEventListener("input", () => {
    elements.categoryName.setCustomValidity("");
  });
}

async function init() {
  bindEvents();

  try {
    const config = await SupabaseClient.loadConfig();
    state.config = config;
    state.client = SupabaseClient.createClient(config);
    await loadData();
  } catch (error) {
    markFormsBusy(true);
    renderCategories();
    renderCategoryControls();
    renderTasks();
    setStatus(error.message, "error");
  }
}

document.addEventListener("DOMContentLoaded", init);