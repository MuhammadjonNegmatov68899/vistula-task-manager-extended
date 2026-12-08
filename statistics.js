"use strict";

const statsState = {
  client: null,
  isBusy: false,
};

const statsElements = {
  statusMessage: document.getElementById("status-message"),
  refresh: document.getElementById("refresh-statistics"),
  updatedAt: document.getElementById("updated-at"),
  totalTasks: document.getElementById("total-tasks"),
  completedTasks: document.getElementById("completed-tasks"),
  incompleteTasks: document.getElementById("incomplete-tasks"),
  completionPercentage: document.getElementById("completion-percentage"),
  categoryStats: document.getElementById("category-stats"),
  categorySummary: document.getElementById("category-stats-summary"),
};

function setStatsStatus(message, type = "info") {
  const el = statsElements.statusMessage;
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

async function fetchAllRows(table, query) {
  const pageSize = 500;
  const results = [];
  let offset = 0;

  while (true) {
    const rows = await statsState.client.select(
      table,
      `${query}&limit=${pageSize}&offset=${offset}`
    );

    if (!Array.isArray(rows)) {
      throw new Error("Invalid statistics response.");
    }

    if (rows.length === 0) break;

    results.push(...rows);
    offset += rows.length;
  }

  return results;
}

async function fetchCategories() {
  return fetchAllRows(
    statsState.client.categoriesTable,
    "select=*&order=name.asc,id.asc"
  );
}

async function fetchTasks() {
  return fetchAllRows(
    statsState.client.tasksTable,
    "select=id,title,completed,category_id,categories(name)&order=id.asc"
  );
}
function formatPercentage(completed, total) {
  if (total === 0) return "0%";
  const value = (completed / total) * 100;
  const rounded = Math.round(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)}%`;
}

function buildCategoryBreakdown(categories, tasks) {
  const rows = new Map();

  for (const category of categories) {
    rows.set(String(category.id), {
      id: category.id,
      name: String(category.name),
      count: 0,
      completed: 0,
    });
  }

  let uncategorized = 0;

  for (const task of tasks) {
    const key = task.category_id != null ? String(task.category_id) : "";
    const row = rows.get(key);

    if (row) {
      row.count += 1;
      if (task.completed) row.completed += 1;
      continue;
    }

    uncategorized += 1;

    const embeddedName =
      task.categories && typeof task.categories === "object"
        ? task.categories.name
        : null;
    const fallbackKey = embeddedName ? `name:${embeddedName}` : "uncategorized";

    if (!rows.has(fallbackKey)) {
      rows.set(fallbackKey, {
        id: fallbackKey,
        name: embeddedName ? String(embeddedName) : "Uncategorized",
        count: 0,
        completed: 0,
      });
    }

    const fallbackRow = rows.get(fallbackKey);
    fallbackRow.count += 1;
    if (task.completed) fallbackRow.completed += 1;
  }

  return {
    rows: [...rows.values()],
    uncategorized,
  };
}

function renderCategoryRows(rows, totalTasks) {
  const nodes = rows.map((row) => {
    const li = document.createElement("li");
    li.className = "category-stat";

    const name = document.createElement("span");
    name.className = "category-stat-name";
    name.textContent = row.name;

    const count = document.createElement("span");
    count.className = "category-stat-count";
    const incomplete = row.count - row.completed;
    const percentage = formatPercentage(row.completed, row.count);

    count.textContent =
      `${row.count} tasks | ${row.completed} completed | ` +
      `${incomplete} incomplete | ${percentage} complete`;

    const track = document.createElement("div");
    track.className = "progress-track";
    track.setAttribute("role", "progressbar");
    track.setAttribute("aria-label", `${row.name}: ${row.count} of ${totalTasks} tasks`);
    track.setAttribute("aria-valuemin", "0");
    track.setAttribute("aria-valuemax", String(Math.max(totalTasks, 1)));
    track.setAttribute("aria-valuenow", String(row.count));

    const fill = document.createElement("div");
    fill.className = "progress-fill";
    const share = totalTasks === 0 ? 0 : (row.count / totalTasks) * 100;
    fill.style.width = `${share}%`;
    track.append(fill);

    li.append(name, count, track);
    return li;
  });

  statsElements.categoryStats.replaceChildren(...nodes);
}

function renderStatistics(categories, tasks) {
  const total = tasks.length;
  const completed = tasks.filter((task) => Boolean(task.completed)).length;
  const incomplete = total - completed;

  statsElements.totalTasks.textContent = String(total);
  statsElements.completedTasks.textContent = String(completed);
  statsElements.incompleteTasks.textContent = String(incomplete);
  statsElements.completionPercentage.textContent = formatPercentage(
    completed,
    total
  );

  const { rows, uncategorized } = buildCategoryBreakdown(categories, tasks);
  renderCategoryRows(rows, total);

  const categoryLabel = rows.length === 1 ? "category" : "categories";
  const parts = [
    `${rows.length} ${categoryLabel}`,
    `${total} ${total === 1 ? "task" : "tasks"} in total`,
  ];
  if (uncategorized > 0) {
    parts.push(`${uncategorized} without a matching category`);
  }
  statsElements.categorySummary.textContent = parts.join(" \u00b7 ");

  if (rows.length === 0) {
    const empty = document.createElement("li");
    empty.className = "empty-state";
    empty.textContent = "No categories found in the database.";
    statsElements.categoryStats.replaceChildren(empty);
  }

  const now = new Date();
  statsElements.updatedAt.textContent = `Updated ${now.toLocaleString()}`;
}

async function loadStatistics() {
  if (statsState.isBusy) return;

  statsState.isBusy = true;
  statsElements.refresh.disabled = true;
  setStatsStatus("Retrieving live statistics from Supabase...", "loading");

  try {
    const [categories, tasks] = await Promise.all([
      fetchCategories(),
      fetchTasks(),
    ]);

    renderStatistics(categories, tasks);
    setStatsStatus(
      `Statistics refreshed: ${tasks.length} task(s) across ${categories.length} category(ies).`,
      "success"
    );
  } catch (error) {
    setStatsStatus(error.message, "error");
  } finally {
    statsState.isBusy = false;
    statsElements.refresh.disabled = false;
  }
}

async function initStatistics() {
  statsElements.refresh.addEventListener("click", loadStatistics);

  try {
    const config = await SupabaseClient.loadConfig();
    statsState.client = SupabaseClient.createClient(config);
    await loadStatistics();
  } catch (error) {
    statsElements.refresh.disabled = true;
    setStatsStatus(error.message, "error");
  }
}

document.addEventListener("DOMContentLoaded", initStatistics);