"use strict";

/**
 * Small, dependency-free Supabase REST client shared by index.html and
 * statistics.html. Only public client-side configuration is used.
 */
(function initialiseSupabaseClient(global) {
  const CONFIG_PATH = "./config.json";
  const DEFAULT_TIMEOUT_MS = 15000;

  function isPlainObject(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function assertIdentifier(value, label) {
    if (typeof value !== "string" || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(value)) {
      throw new Error(
        `${label} must be a valid PostgreSQL identifier (letters, digits, underscore).`
      );
    }
    return value;
  }

  /**
   * Load and validate config.json. The publishable key is safe for the browser;
   * service_role keys and database passwords must never be placed there.
   */
  async function loadConfig() {
    let response;
    try {
      response = await fetch(`${CONFIG_PATH}?v=${Date.now()}`, {
        cache: "no-store",
      });
    } catch (error) {
      throw new Error(
        "Could not load config.json. Open the app through a web server, not file://.",
        { cause: error }
      );
    }

    if (!response.ok) {
      throw new Error(`Failed to load config.json (HTTP ${response.status}).`);
    }

    let config;
    try {
      config = await response.json();
    } catch (error) {
      throw new Error("config.json is not valid JSON.", { cause: error });
    }

    if (!isPlainObject(config)) {
      throw new Error("config.json must contain a JSON object.");
    }

    const supabaseUrl = String(config.supabaseUrl || "").trim();
    const publishableKey = String(config.supabasePublishableKey || "").trim();

    if (!supabaseUrl || !publishableKey) {
      throw new Error(
        "config.json is missing supabaseUrl or supabasePublishableKey."
      );
    }

    if (
      supabaseUrl.includes("YOUR_PROJECT_REF") ||
      publishableKey.includes("YOUR_SUPABASE")
    ) {
      throw new Error(
        "Supabase credentials in config.json are still placeholders."
      );
    }

    let parsedUrl;
    try {
      parsedUrl = new URL(supabaseUrl);
    } catch (error) {
      throw new Error("supabaseUrl in config.json is not a valid URL.", {
        cause: error,
      });
    }

    if (parsedUrl.protocol !== "https:" && parsedUrl.hostname !== "localhost") {
      throw new Error("supabaseUrl must use HTTPS (except localhost).");
    }

    const schema = assertIdentifier(
      String(config.schema || "public").trim(),
      "schema"
    );
    const tasksTable = assertIdentifier(
      String(config.tasksTable || config.tableName || "tasks").trim(),
      "tasksTable"
    );
    const categoriesTable = assertIdentifier(
      String(config.categoriesTable || "categories").trim(),
      "categoriesTable"
    );

    return {
      supabaseUrl: supabaseUrl.replace(/\/+$/, ""),
      supabasePublishableKey: publishableKey,
      schema,
      tasksTable,
      categoriesTable,
    };
  }

  function createClient(config) {
    if (!isPlainObject(config)) {
      throw new Error("createClient requires a configuration object.");
    }

    const restUrl = `${config.supabaseUrl}/rest/v1`;
    const key = config.supabasePublishableKey;
    const schema = config.schema || "public";

    function buildHeaders(method, extraHeaders, prefer) {
      const headers = {
        apikey: key,
        Accept: "application/json",
        ...extraHeaders,
      };

      // PostgREST selects a non-public schema through profile headers.
      if (schema !== "public") {
        headers["Accept-Profile"] = schema;
        if (method !== "GET" && method !== "HEAD") {
          headers["Content-Profile"] = schema;
        }
      }

      // Legacy anon JWT keys also work as Bearer tokens. New sb_publishable_
      // keys must only be sent in the apikey header.
      if (key.startsWith("eyJ")) {
        headers.Authorization = `Bearer ${key}`;
      }

      if (prefer) {
        headers.Prefer = prefer;
      }

      return headers;
    }

    async function request(path, options = {}) {
      const method = options.method || "GET";
      const headers = buildHeaders(method, options.headers, options.prefer);

      if (options.body !== undefined && !headers["Content-Type"]) {
        headers["Content-Type"] = "application/json";
      }

      const signal =
        typeof AbortSignal !== "undefined" &&
        typeof AbortSignal.timeout === "function"
          ? AbortSignal.timeout(options.timeoutMs || DEFAULT_TIMEOUT_MS)
          : undefined;

      let response;
      try {
        response = await fetch(`${restUrl}/${path}`, {
          method,
          headers,
          body: options.body,
          signal,
        });
      } catch (error) {
        if (
          typeof DOMException !== "undefined" &&
          error instanceof DOMException &&
          error.name === "TimeoutError"
        ) {
          throw new Error("The request to Supabase timed out.", {
            cause: error,
          });
        }
        throw new Error(
          "Network error while contacting Supabase. Check the connection and supabaseUrl.",
          { cause: error }
        );
      }

      const rawText = await response.text();
      let data = null;

      if (rawText) {
        try {
          data = JSON.parse(rawText);
        } catch {
          data = rawText;
        }
      }

      if (!response.ok) {
        const serverMessage =
          (isPlainObject(data) &&
            (data.message ||
              data.error_description ||
              data.error ||
              data.hint ||
              data.details)) ||
          response.statusText ||
          `HTTP ${response.status}`;

        const error = new Error(
          `Supabase error (${response.status}): ${serverMessage}`
        );
        error.status = response.status;
        error.details = data;
        throw error;
      }

      return data;
    }

    function tablePath(tableName, query) {
      const encodedTable = encodeURIComponent(tableName);
      return query ? `${encodedTable}?${query}` : encodedTable;
    }

    function select(tableName, query) {
      return request(tablePath(tableName, query), { method: "GET" });
    }

    function post(tableName, values) {
      return request(tablePath(tableName), {
        method: "POST",
        body: JSON.stringify(values),
        prefer: "return=representation",
      });
    }

    function patch(tableName, query, values) {
      return request(tablePath(tableName, query), {
        method: "PATCH",
        body: JSON.stringify(values),
        prefer: "return=representation",
      });
    }

    function remove(tableName, query) {
      return request(tablePath(tableName, query), {
        method: "DELETE",
        prefer: "return=representation",
      });
    }

    return {
      request,
      select,
      post,
      patch,
      remove,
      tablePath,
      schema,
      tasksTable: config.tasksTable || config.tableName || "tasks",
      categoriesTable: config.categoriesTable || "categories",
    };
  }

  global.SupabaseClient = {
    loadConfig,
    createClient,
  };
})(window);
