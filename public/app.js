import { barChart, el, FILLS, GRADIENT, OTHER_FILL, shareBar, sparkline, swatch } from "./chart.js";

const DAY_MS = 86_400_000;
const RANGES = { "7d": 7, "30d": 30, "90d": 90, all: null };
const DEFAULT_RANGE = "30d";
const PAGES = { overview: ["Overview", overview], models: ["Models", models], costs: ["Costs", costs] };

const main = document.querySelector("main");
const memberSelect = document.querySelector("select");

// Numbers

const integer = new Intl.NumberFormat("en-US").format;
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format;
const percent = (part, whole, digits = 1) => (whole ? `${((part / whole) * 100).toFixed(digits)}%` : "–");
const plural = (count, noun) => `${integer(count)} ${noun}${count === 1 ? "" : "s"}`;

function dollars(value, digits = value > 0 && value < 0.01 ? 4 : 2) {
  if (!value) return "$0";
  if (value < 0.0001) return "<$0.0001";
  return `$${value.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}
/** A cost of zero means free only if everything had a price. */
const estimate = ({ costUsd, unpricedRequests }) => (!costUsd && unpricedRequests ? "N/A" : dollars(costUsd));
const dollarAxis = (value) => (value >= 10_000 ? `$${compact(value)}` : dollars(value, Number.isInteger(value) ? 0 : 2));

// Data. Dates are days since 1970, so nothing depends on the viewer's timezone.

const toDay = (date) => Date.parse(`${date}T00:00:00Z`) / DAY_MS;
const today = () => Math.floor(Date.now() / DAY_MS);
const dateFormat = (options) => {
  const format = new Intl.DateTimeFormat("en-US", { ...options, timeZone: "UTC" });
  return (day) => format.format(day * DAY_MS);
};
const shortDate = dateFormat({ month: "short", day: "numeric" });
const longDate = dateFormat({ month: "short", day: "numeric", year: "numeric" });
const weekdayDate = dateFormat({ weekday: "short", month: "short", day: "numeric", year: "numeric" });
const shortMonth = dateFormat({ month: "short", year: "numeric" });
const longMonth = dateFormat({ month: "long", year: "numeric" });

const UNITS = {
  day: { start: (day) => day, label: shortDate, title: weekdayDate },
  week: { start: (day) => day - ((day + 3) % 7), label: shortDate, title: (day) => `Week of ${longDate(day)}` },
  month: {
    start: (day) => {
      const date = new Date(day * DAY_MS);
      return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1) / DAY_MS;
    },
    label: shortMonth,
    title: longMonth,
  },
};

const requests = new Map();

function load(path) {
  let request = requests.get(path);
  if (!request) {
    // Cloudflare lets browsers keep these responses for hours, which would show old usage.
    request = fetch(path, { cache: "no-store" }).then((response) => {
      if (!response.ok) throw new Error(`${path} answered ${response.status}`);
      return response.json();
    });
    request.catch(() => requests.delete(path));
    requests.set(path, request);
  }
  return request;
}

async function loadUsage({ range, member }) {
  const params = new URLSearchParams();
  if (RANGES[range]) params.set("from", new Date((today() - RANGES[range] + 1) * DAY_MS).toISOString().slice(0, 10));
  if (member) params.set("member", member);
  return (await load(`/api/usage?${params}`)).usage;
}

function sumUsage(rows) {
  const sum = {
    requests: 0,
    unpricedRequests: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    costUsd: 0,
  };
  for (const row of rows) for (const field in sum) sum[field] += row[field];
  return { ...sum, tokens: tokensOf(sum) };
}

const tokensOf = (row) => row.inputTokens + row.outputTokens + row.cacheReadTokens + row.cacheWriteTokens;
/** Cache reads out of everything read. */
const cacheRate = (row) => percent(row.cacheReadTokens, row.cacheReadTokens + row.inputTokens);

/** Everything the pages show, worked out from the API's rows of one day and model each. */
function summarise(rows, range) {
  const days = rows.map((row) => toDay(row.date));
  // A member east of UTC may already be on tomorrow.
  const last = Math.max(today(), days.at(-1));
  const first = RANGES[range] ? today() - RANGES[range] + 1 : days[0];
  const length = last - first + 1;
  const unitName = length <= 120 ? "day" : length <= 840 ? "week" : "month";
  const unit = UNITS[unitName];

  const starts = new Map();
  for (let day = first; day <= last; day++) {
    const start = unit.start(day);
    if (!starts.has(start)) starts.set(start, starts.size);
  }
  const slots = days.map((day) => starts.get(unit.start(day)));
  /** Sums value(row) per bucket, over the rows that pass `filter`. */
  const spread = (value, filter = () => true) => {
    const values = Array(starts.size).fill(0);
    rows.forEach((row, i) => filter(row) && (values[slots[i]] += value(row)));
    return values;
  };

  const models = [...Map.groupBy(rows, (row) => row.model)].map(([model, own]) => ({ model, ...sumUsage(own) }));
  return {
    total: sumUsage(rows),
    activeDays: new Set(days).size,
    models,
    unit: unitName,
    buckets: [...starts.keys()].map((start) => ({ label: unit.label(start), title: unit.title(start) })),
    spread,
  };
}

const ranked = (models, metric) =>
  models.filter((model) => model[metric] > 0).sort((a, b) => b[metric] - a[metric]);

/** The biggest models by `metric` as chart series, with the rest summed as one. */
function modelSeries({ models, spread }, metric) {
  const all = ranked(models, metric);
  const top = all.slice(0, FILLS.length);
  // The top models by cost keep their fills on every page; others use what's left.
  const byCost = new Map(ranked(models, "costUsd").slice(0, FILLS.length).map(({ model }, i) => [model, FILLS[i]]));
  const kept = new Map(top.filter(({ model }) => byCost.has(model)).map(({ model }) => [model, byCost.get(model)]));
  const free = FILLS.filter((fill) => ![...kept.values()].includes(fill));

  const fills = new Map(top.map(({ model }) => [model, kept.get(model) ?? free.shift()]));
  const series = top.map(({ model, [metric]: total }) => ({
    name: model,
    fill: fills.get(model),
    total,
    values: spread((row) => row[metric], (row) => row.model === model),
  }));
  const rest = all.slice(FILLS.length);
  if (rest.length) {
    series.push({
      name: rest.length === 1 ? rest[0].model : `${rest.length} more models`,
      fill: OTHER_FILL,
      total: rest.reduce((sum, model) => sum + model[metric], 0),
      values: spread((row) => row[metric], (row) => !fills.has(row.model)),
    });
  }
  return { series, fillOf: (model) => fills.get(model) ?? OTHER_FILL };
}

// Building blocks

function stats(...items) {
  return el(
    "dl",
    { className: "stats" },
    ...items.map(([label, value, hint]) =>
      el(
        "div",
        {},
        el("dt", {}, label),
        el("dd", { className: "value" }, value),
        ...(hint ? [el("dd", { className: "hint" }, hint)] : []),
      ),
    ),
  );
}

function section(title, controls, ...children) {
  return el("section", {}, el("header", {}, el("h2", {}, title), ...controls), ...children);
}

/** A chart with options to switch what it shows. `build` returns [title, ...content]. */
function switchable(name, options, build) {
  const heading = el("h2", {});
  const content = el("div", {});
  const show = (value) => {
    const [title, ...children] = build(value);
    heading.textContent = title;
    content.replaceChildren(...children);
  };
  const choice = el("fieldset", { className: "choice" }, el("legend", { className: "hidden" }, name));
  Object.entries(options).forEach(([value, label], i) => {
    const input = el("input", { type: "radio", name, checked: !i, onchange: () => show(value) });
    choice.append(el("label", {}, input, el("span", {}, label)));
  });
  show(Object.keys(options)[0]);
  return el("section", {}, el("header", {}, heading, choice), content);
}

function legend(items) {
  return el(
    "ul",
    { className: "legend" },
    ...items.map(({ name, fill, value }) =>
      el("li", {}, swatch(fill), name, el("span", { className: "value" }, value)),
    ),
  );
}

/** Columns are { title, show(row), sort(row) }; clicking a title sorts by it, biggest first. */
function table(rows, columns, initial) {
  const body = el("tbody", {});
  const heads = columns.map(({ title }) => el("th", { scope: "col" }, title));
  let sorted;
  let descending;

  function sort(index) {
    const { sort: key, text } = columns[index];
    descending = index === sorted ? !descending : !text;
    sorted = index;
    const order = descending ? -1 : 1;
    const compare = (a, b) => (text ? key(a).localeCompare(key(b), "en", { numeric: true }) : key(a) - key(b));
    body.replaceChildren(
      ...rows
        .toSorted((a, b) => order * compare(a, b))
        .map((row) => el("tr", {}, ...columns.map(({ show }) => el("td", {}, show(row))))),
    );
    heads.forEach((head, i) => {
      if (i === index) head.setAttribute("aria-sort", descending ? "descending" : "ascending");
      else head.removeAttribute("aria-sort");
    });
  }

  columns.forEach(({ title, sort: key }, i) => {
    if (key) heads[i].replaceChildren(el("button", { type: "button", onclick: () => sort(i) }, title));
  });
  sort(initial);
  return el("div", { className: "scroll" }, el("table", {}, el("thead", {}, el("tr", {}, ...heads)), body));
}

const number = (title, field, format = integer) => ({
  title,
  sort: (row) => row[field],
  show: (row) => format(row[field]),
});

const modelColumn = (fillOf) => ({
  title: "Model",
  text: true,
  sort: (row) => row.model,
  show: (row) => el("span", { className: "model" }, swatch(fillOf(row.model)), row.model),
});

// Pages

function overview({ total, buckets, unit, spread }) {
  const cost = estimate(total);
  const metrics = {
    cost: ["Cost", (row) => row.costUsd, dollarAxis, (value) => dollars(value)],
    tokens: ["Tokens", tokensOf, compact, compact],
    requests: ["Requests", (row) => row.requests, compact, integer],
  };
  const mix = [
    { name: "Cache read", value: total.cacheReadTokens, fill: FILLS[0] },
    { name: "Cache write", value: total.cacheWriteTokens, fill: FILLS[1] },
    { name: "Uncached input", value: total.inputTokens, fill: FILLS[2] },
    { name: "Output", value: total.outputTokens, fill: FILLS[4] },
  ];
  return [
    el(
      "div",
      { className: "lead" },
      el(
        "dl",
        { className: "total" },
        el("dt", {}, "API-equivalent cost"),
        cost.startsWith("$")
          ? el("dd", {}, el("span", { className: "accent" }, "$"), cost.slice(1))
          : el("dd", {}, cost),
      ),
      stats(
        ["Tokens", compact(total.tokens)],
        ["Requests", integer(total.requests)],
        ["Cache rate", cacheRate(total)],
      ),
    ),
    switchable("Activity", { cost: "Cost", tokens: "Tokens", requests: "Requests" }, (key) => {
      const [name, value, axis, format] = metrics[key];
      const title = `${name} per ${unit}`;
      const series = [{ name, fill: GRADIENT, values: spread(value) }];
      return [title, barChart({ label: title, buckets, series, axis, format })];
    }),
    ...(total.tokens
      ? [
          section(
            "Token mix",
            [],
            shareBar(mix, "Token mix"),
            legend(
              mix.map(({ name, value, fill }) => ({
                name,
                fill,
                value: `${compact(value)} · ${percent(value, total.tokens)}`,
              })),
            ),
          ),
        ]
      : []),
  ];
}

function models(usage) {
  const { total, models, buckets, unit, spread } = usage;
  const { series, fillOf } = modelSeries(usage, "requests");
  const [top] = ranked(models, "requests");
  const perBucket = spread((row) => row.requests);
  const shares = series.map((one) => ({
    ...one,
    values: one.values.map((value, i) => (value ? value / perBucket[i] : 0)),
  }));
  const trends = Map.groupBy(models, ({ model }) => model);
  for (const model of trends.keys()) trends.set(model, spread(tokensOf, (row) => row.model === model));

  return [
    stats(
      ["Models used", integer(models.length)],
      ["Most used", top?.model ?? "–", top && `${percent(top.requests, total.requests)} of requests`],
      ["Requests", integer(total.requests)],
      ["API-equivalent cost", estimate(total)],
    ),
    switchable("Requests by model", { share: "Share", count: "Requests" }, (mode) => {
      const share = mode === "share";
      const title = share ? `Share of requests per ${unit}` : `Requests per ${unit}`;
      return [
        title,
        barChart({
          label: title,
          buckets,
          series: share ? shares : series,
          axis: share ? (value) => percent(value, 1, 0) : compact,
          format: share ? (value) => percent(value, 1) : integer,
          share,
        }),
        legend(series.map(({ name, fill, total: own }) => ({ name, fill, value: percent(own, total.requests) }))),
      ];
    }),
    section(
      "All models",
      [],
      table(
        models,
        [
          modelColumn(fillOf),
          number("Requests", "requests"),
          { title: "Cost", sort: (row) => row.costUsd, show: estimate },
          number("Tokens", "tokens", compact),
          number("Uncached input", "inputTokens", compact),
          number("Cache read", "cacheReadTokens", compact),
          number("Cache write", "cacheWriteTokens", compact),
          number("Output", "outputTokens", compact),
          {
            title: "Cache rate",
            sort: (row) => row.cacheReadTokens / (row.cacheReadTokens + row.inputTokens || 1),
            show: cacheRate,
          },
          { title: "Trend", show: (row) => sparkline(trends.get(row.model), fillOf(row.model)) },
        ],
        1,
      ),
    ),
  ];
}

function costs(usage) {
  const { total, models, buckets, unit, activeDays } = usage;
  const { series, fillOf } = modelSeries(usage, "costUsd");
  const [top] = ranked(models, "costUsd");
  const priced = (row) => row.requests - row.unpricedRequests;
  const perRequest = (row) => (priced(row) ? row.costUsd / priced(row) : 0);
  const showPerRequest = (row) => (priced(row) ? dollars(perRequest(row), 4) : "–");
  const title = `Cost per ${unit}`;

  return [
    stats(
      ["API-equivalent cost", estimate(total)],
      [
        "Average per day",
        estimate({ ...total, costUsd: total.costUsd / activeDays }),
        `over ${plural(activeDays, "active day")}`,
      ],
      ["Top model", top?.model ?? "–", top && `${dollars(top.costUsd)} · ${percent(top.costUsd, total.costUsd)}`],
      ["Per priced request", showPerRequest(total)],
      ["Unpriced requests", integer(total.unpricedRequests), total.unpricedRequests && "not in the cost"],
    ),
    section(
      title,
      [],
      barChart({ label: title, buckets, series, axis: dollarAxis, format: (value) => dollars(value) }),
      legend(series.map(({ name, fill, total: own }) => ({ name, fill, value: dollars(own) }))),
    ),
    section(
      "By model",
      [],
      table(
        models,
        [
          modelColumn(fillOf),
          number("Requests", "requests"),
          { title: "Cost", sort: (row) => row.costUsd, show: estimate },
          { title: "Share", sort: (row) => row.costUsd, show: (row) => percent(row.costUsd, total.costUsd) },
          { title: "Per request", sort: perRequest, show: showPerRequest },
          number("Unpriced", "unpricedRequests", (count) => (count ? integer(count) : "–")),
        ],
        2,
      ),
    ),
  ];
}

// Navigation

function readView() {
  const params = new URLSearchParams(location.search);
  const page = location.pathname.slice(1);
  const range = params.get("range");
  return {
    page: Object.hasOwn(PAGES, page) ? page : "overview",
    range: Object.hasOwn(RANGES, range) ? range : DEFAULT_RANGE,
    member: params.get("member") ?? "",
  };
}

function viewUrl({ page, range, member }) {
  const params = new URLSearchParams();
  if (range !== DEFAULT_RANGE) params.set("range", range);
  if (member) params.set("member", member);
  const query = params.toString();
  return `/${page === "overview" ? "" : page}${query && `?${query}`}`;
}

function go(url) {
  history.pushState(null, "", url);
  show();
}

let turn = 0;

async function show() {
  const view = readView();
  const [title, render] = PAGES[view.page];
  document.title = view.page === "overview" ? "Tokenware" : `${title} · Tokenware`;
  for (const [field, links] of [["page", "nav.pages a"], ["range", "nav.ranges a"]]) {
    for (const link of document.querySelectorAll(links)) {
      const value = link.dataset[field];
      link.href = viewUrl({ ...view, [field]: value });
      if (value === view[field]) link.setAttribute("aria-current", field === "page" ? "page" : "true");
      else link.removeAttribute("aria-current");
    }
  }

  const own = ++turn;
  main.ariaBusy = "true";
  let content;
  try {
    const [rows, { members }] = await Promise.all([loadUsage(view), load("/api/members")]);
    if (own !== turn) return;
    memberSelect.replaceChildren(new Option("Everyone", ""), ...members.map((name) => new Option(name)));
    memberSelect.value = view.member;
    content = rows.length
      ? render(summarise(rows, view.range))
      : [el("p", { className: "message" }, "No usage in this range.")];
  } catch (error) {
    if (own !== turn) return;
    console.error(error);
    const retry = el("button", { type: "button", onclick: show }, "Try again");
    content = [el("p", { className: "message", role: "alert" }, "Couldn't load usage. ", retry)];
  }
  main.replaceChildren(el("h1", { className: "hidden" }, title), ...content);
  main.ariaBusy = "false";
}

document.addEventListener("click", (event) => {
  const link = event.target.closest("nav a");
  if (!link || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  go(link.href);
});
memberSelect.addEventListener("change", () => go(viewUrl({ ...readView(), member: memberSelect.value })));
addEventListener("popstate", show);
show();
