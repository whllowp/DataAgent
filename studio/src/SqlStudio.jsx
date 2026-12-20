import React from 'react';
import { createApi, DEFAULT_API_BASE, DEFAULT_TOKEN, storageGet, storageSet } from './api.js';
import { css } from './styles.js';
import { Icon, DataAgentIcon } from './icons.jsx';

const DEFAULT_SQL = `SELECT c.city,
       COUNT(*) AS orders,
       SUM(o.amount) AS gmv
FROM sales_orders o
JOIN customers c ON c.id = o.customer_id
WHERE o.order_date >= '2025-01-01'
  AND o.order_date < '2026-01-01'
GROUP BY c.city
ORDER BY gmv DESC`;

const FORMAT_KEYWORDS = [
  'LEFT OUTER JOIN', 'RIGHT OUTER JOIN', 'FULL OUTER JOIN', 'LEFT JOIN', 'RIGHT JOIN',
  'INNER JOIN', 'CROSS JOIN', 'GROUP BY', 'ORDER BY', 'UNION ALL', 'UNION', 'FROM', 'WHERE',
  'HAVING', 'LIMIT', 'OFFSET', 'JOIN', 'ON', 'WITH', 'SELECT', 'INSERT', 'UPDATE', 'DELETE',
];

function uid() {
  return `t_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatTime(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleString('zh-CN', { hour12: false });
  } catch {
    return value;
  }
}

function formatDuration(ms) {
  if (ms == null) return '—';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(2)} s`;
}

function formatBytes(value) {
  if (value == null) return '—';
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / 1024 / 1024).toFixed(1)} MB`;
}

function formatUptime(seconds) {
  if (seconds == null) return '—';
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor((seconds % 86400) / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${minutes}m`;
  return `${minutes}m`;
}

function formatInterval(ms) {
  if (ms == null) return '—';
  if (ms >= 3600000) return `${(ms / 3600000).toFixed(1)}h`;
  if (ms >= 60000) return `${(ms / 60000).toFixed(0)}m`;
  return formatDuration(ms);
}

function quoteIdent(name) {
  return name && /^[A-Za-z_][A-Za-z0-9_$]*$/.test(name) ? name : `"${String(name || '').replaceAll('"', '""')}"`;
}

function formatSql(sql) {
  if (!sql || !sql.trim()) return sql;
  let out = '';
  let i = 0;
  let depth = 0;
  let quote = null;
  const upper = sql.toUpperCase();
  while (i < sql.length) {
    const ch = sql[i];
    if (quote) {
      out += ch;
      if (ch === quote) {
        if (sql[i + 1] === quote) {
          out += sql[i + 1];
          i += 2;
          continue;
        }
        quote = null;
      }
      i++;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      out += ch;
      i++;
      continue;
    }
    if (ch === '-' && sql[i + 1] === '-') {
      const end = sql.indexOf('\n', i);
      const comment = end === -1 ? sql.slice(i) : sql.slice(i, end);
      out += comment + (end === -1 ? '' : '\n');
      i = end === -1 ? sql.length : end + 1;
      continue;
    }
    if (ch === '(') {
      depth++;
      out += ch;
      i++;
      continue;
    }
    if (ch === ')') {
      depth = Math.max(0, depth - 1);
      out += ch;
      i++;
      continue;
    }
    if (/\s/.test(ch)) {
      if (!out.endsWith(' ') && !out.endsWith('\n')) out += ' ';
      i++;
      continue;
    }
    if (depth === 0) {
      let matched = null;
      for (const keyword of FORMAT_KEYWORDS) {
        if (upper.startsWith(keyword, i)) {
          const before = i === 0 ? ' ' : sql[i - 1];
          const after = sql[i + keyword.length] || ' ';
          if (!/[A-Za-z0-9_$]/.test(before) && !/[A-Za-z0-9_$]/.test(after)) {
            matched = keyword;
            break;
          }
        }
      }
      if (matched) {
        const trimmed = out.replace(/[ \t]+$/, '');
        if (trimmed && !trimmed.endsWith('\n')) out = `${trimmed}\n`;
        out += matched;
        i += matched.length;
        continue;
      }
    }
    out += ch;
    i++;
  }
  return out
    .split('\n')
    .map((line) => line.replace(/[ \t]+/g, ' ').trimEnd())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const area = document.createElement('textarea');
  area.value = text;
  area.style.position = 'fixed';
  area.style.opacity = '0';
  document.body.appendChild(area);
  area.select();
  document.execCommand('copy');
  area.remove();
}

function csvEscape(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'object' ? JSON.stringify(value) : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

function downloadCsv(result, datasourceName) {
  if (!result || !result.columns || !result.rows) return;
  const lines = [
    result.columns.map((column) => csvEscape(column.label || column.name)).join(','),
    ...result.rows.map((row) => row.map(csvEscape).join(',')),
  ];
  const blob = new Blob([`\ufeff${lines.join('\r\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `dataagent-${(datasourceName || 'result').replace(/[^\w\u4e00-\u9fa5-]+/g, '_')}-${Date.now()}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}

function parseTags(tags) {
  if (!tags) return [];
  return String(tags).split(/[,，]/).map((tag) => tag.trim()).filter(Boolean);
}

function severityLabel(level) {
  return { HIGH: '高', MEDIUM: '中', LOW: '低', INFO: '提示' }[String(level || '').toUpperCase()] || level;
}

function verdictLabel(verdict) {
  return {
    FASTER: '候选更快',
    SLOWER: '候选更慢',
    SIMILAR: '差异不显著',
    ORIGINAL_FAILED: '原 SQL 失败',
    CANDIDATE_FAILED: '候选 SQL 失败',
    PLAN_ONLY: '仅计划对比',
  }[verdict] || verdict;
}

function nextTabTitle(tabs) {
  const numbers = tabs
    .map((tab) => /^查询 (\d+)$/.exec(tab.title))
    .filter(Boolean)
    .map((match) => Number(match[1]));
  return `查询 ${numbers.length ? Math.max(...numbers) + 1 : 1}`;
}

function normalizeSqlValue(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export function SqlStudio({ embedded = false }) {
  const [theme, setTheme] = React.useState(() =>
    storageGet('dataagent.theme', embedded
      ? (document.body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light')
      : 'dark'),
  );
  const [apiBase, setApiBase] = React.useState(() => storageGet('dataagent.apiBase', DEFAULT_API_BASE));
  const [token, setToken] = React.useState(() => storageGet('dataagent.token', DEFAULT_TOKEN));
  const [settingsOpen, setSettingsOpen] = React.useState(false);
  const [connectionOpen, setConnectionOpen] = React.useState(false);
  const [opsOpen, setOpsOpen] = React.useState(false);
  const [ops, setOps] = React.useState(null);
  const [opsLoading, setOpsLoading] = React.useState(false);
  const [opsError, setOpsError] = React.useState('');
  const [opsRunningBenchmarks, setOpsRunningBenchmarks] = React.useState(false);
  const [rsiOpen, setRsiOpen] = React.useState(false);
  const [rsiOverview, setRsiOverview] = React.useState(null);
  const [rsiDetail, setRsiDetail] = React.useState(null);
  const [rsiLoading, setRsiLoading] = React.useState(false);
  const [rsiRunning, setRsiRunning] = React.useState(false);
  const [rsiError, setRsiError] = React.useState('');
  const [evolutionOpen, setEvolutionOpen] = React.useState(false);
  const [evolutionOverview, setEvolutionOverview] = React.useState(null);
  const [evolutionMetrics, setEvolutionMetrics] = React.useState(null);
  const [evolutionProposals, setEvolutionProposals] = React.useState([]);
  const [evolutionSelectedId, setEvolutionSelectedId] = React.useState('');
  const [evolutionLoading, setEvolutionLoading] = React.useState(false);
  const [evolutionBusy, setEvolutionBusy] = React.useState('');
  const [evolutionError, setEvolutionError] = React.useState('');
  const [evolutionView, setEvolutionView] = React.useState({ status: 'ALL', kind: '', q: '', page: 0 });
  const [evolutionPageInfo, setEvolutionPageInfo] = React.useState(null);
  const evolutionRequestRef = React.useRef(0);
  const [etlOpen, setEtlOpen] = React.useState(false);
  const [etlLoading, setEtlLoading] = React.useState(false);
  const [etlError, setEtlError] = React.useState('');
  const [etlOverview, setEtlOverview] = React.useState(null);
  const [etlWorkflows, setEtlWorkflows] = React.useState([]);
  const [etlSelected, setEtlSelected] = React.useState(null);
  const [etlGraph, setEtlGraph] = React.useState(null);
  const [etlAnalysis, setEtlAnalysis] = React.useState(null);
  const [etlLineage, setEtlLineage] = React.useState(null);
  const [etlTable, setEtlTable] = React.useState('ODS_ORDERS');
  const api = React.useMemo(() => createApi({ baseUrl: apiBase, token }), [apiBase, token]);

  const [datasources, setDatasources] = React.useState([]);
  const [activeDsId, setActiveDsId] = React.useState(() => storageGet('dataagent.datasource', ''));
  const [loadingDs, setLoadingDs] = React.useState(true);
  const [connError, setConnError] = React.useState('');

  const [schemas, setSchemas] = React.useState([]);
  const [schema, setSchema] = React.useState('');
  const [metaVersion, setMetaVersion] = React.useState(0);
  const [tables, setTables] = React.useState([]);
  const [tablesLoading, setTablesLoading] = React.useState(false);
  const [tableFilter, setTableFilter] = React.useState('');
  const [tableDetails, setTableDetails] = React.useState({});
  const [expandedTable, setExpandedTable] = React.useState('');
  const [metaError, setMetaError] = React.useState('');

  const [tabs, setTabs] = React.useState([{ id: uid(), title: '查询 1', sql: DEFAULT_SQL, dirty: false }]);
  const [activeTabId, setActiveTabId] = React.useState(() => tabs[0]?.id);
  const editorRef = React.useRef(null);
  const gutterRef = React.useRef(null);

  const [busy, setBusy] = React.useState('');
  const [result, setResult] = React.useState(null);
  const [plan, setPlan] = React.useState(null);
  const [resultTab, setResultTab] = React.useState('data');
  const [message, setMessage] = React.useState('');
  const [analysis, setAnalysis] = React.useState(null);
  const [comparison, setComparison] = React.useState(null);
  const [candidateSql, setCandidateSql] = React.useState('');
  const [rightTab, setRightTab] = React.useState('assistant');
  const [rightOpen, setRightOpen] = React.useState(() => (typeof window === 'undefined' ? true : window.innerWidth > 1180));

  const [history, setHistory] = React.useState([]);
  const [historyLoading, setHistoryLoading] = React.useState(false);
  const [historyQuery, setHistoryQuery] = React.useState('');
  const [knowledge, setKnowledge] = React.useState([]);
  const [knowledgeLoading, setKnowledgeLoading] = React.useState(false);
  const [knowledgeQuery, setKnowledgeQuery] = React.useState('');
  const [openKbId, setOpenKbId] = React.useState('');
  const [stats, setStats] = React.useState(null);

  const [sqlAssets, setSqlAssets] = React.useState([]);
  const [assetsLoading, setAssetsLoading] = React.useState(false);
  const [assetQuery, setAssetQuery] = React.useState('');
  const [saveAssetOpen, setSaveAssetOpen] = React.useState(false);

  const [semanticOverview, setSemanticOverview] = React.useState(null);
  const [semanticEntities, setSemanticEntities] = React.useState([]);
  const [semanticMetrics, setSemanticMetrics] = React.useState([]);
  const [semanticTerms, setSemanticTerms] = React.useState([]);
  const [semanticRelationships, setSemanticRelationships] = React.useState([]);
  const [verifiedQueries, setVerifiedQueries] = React.useState([]);
  const [memories, setMemories] = React.useState([]);
  const [memoryCandidates, setMemoryCandidates] = React.useState([]);
  const [semanticLoading, setSemanticLoading] = React.useState(false);
  const [semanticQuery, setSemanticQuery] = React.useState('');
  const [semanticSubTab, setSemanticSubTab] = React.useState('entities');
  const [designIdea, setDesignIdea] = React.useState('');
  const [designResult, setDesignResult] = React.useState(null);
  const [designing, setDesigning] = React.useState(false);
  const [semanticSyncing, setSemanticSyncing] = React.useState(false);

  const [solveTarget, setSolveTarget] = React.useState(null);
  const [toast, setToast] = React.useState(null);

  const activeDs = datasources.find((item) => item.id === activeDsId) || null;
  const activeTab = tabs.find((tab) => tab.id === activeTabId) || tabs[0];
  const filteredTables = React.useMemo(() => {
    const query = tableFilter.trim().toLowerCase();
    if (!query) return tables;
    return tables.filter((table) => table.name.toLowerCase().includes(query));
  }, [tables, tableFilter]);
  const tableCount = tables.length;

  function showToast(msg, type = 'info') {
    setToast({ id: uid(), message: msg, type });
  }

  React.useEffect(() => {
    if (!toast) return undefined;
    const timer = window.setTimeout(() => setToast(null), 4200);
    return () => window.clearTimeout(timer);
  }, [toast]);

  React.useEffect(() => {
    document.body.classList.toggle('da-standalone', !embedded);
    return () => document.body.classList.remove('da-standalone');
  }, [embedded]);

  React.useEffect(() => {
    storageSet('dataagent.theme', theme);
  }, [theme]);

  React.useEffect(() => {
    setResult(null);
    setPlan(null);
    setMessage('');
    setAnalysis(null);
    setComparison(null);
    setCandidateSql('');
    setResultTab('data');
  }, [activeTabId, activeDsId]);

  function openRight(tab) {
    setRightTab(tab);
    setRightOpen(true);
  }

  async function loadDatasources() {
    setLoadingDs(true);
    setConnError('');
    try {
      const payload = await api.datasources();
      const items = payload?.items || [];
      setDatasources(items);
      setActiveDsId((current) => {
        if (items.some((item) => item.id === current)) return current;
        return items[0]?.id || '';
      });
    } catch (error) {
      setConnError(error.message);
      setDatasources([]);
      setActiveDsId('');
    } finally {
      setLoadingDs(false);
    }
  }

  React.useEffect(() => {
    loadDatasources();
  }, [api]);

  React.useEffect(() => {
    if (activeDsId) storageSet('dataagent.datasource', activeDsId);
  }, [activeDsId]);

  React.useEffect(() => {
    if (!activeDsId) {
      setSchemas([]);
      setSchema('');
      return undefined;
    }
    let cancelled = false;
    setSchemas([]);
    setSchema('');
    setTables([]);
    setTableDetails({});
    setExpandedTable('');
    api.schemas(activeDsId)
      .then((payload) => {
        if (cancelled) return;
        const values = payload?.schemas || [];
        setSchemas(values);
        setSchema((current) => (values.includes(current) ? current : values[0] || ''));
      })
      .catch((error) => {
        if (!cancelled) setMetaError(error.message);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDsId, api, metaVersion]);

  React.useEffect(() => {
    if (!activeDsId || !schema) {
      setTables([]);
      return undefined;
    }
    let cancelled = false;
    setTablesLoading(true);
    setMetaError('');
    api.tables(activeDsId, schema)
      .then((payload) => {
        if (!cancelled) setTables(payload?.tables || []);
      })
      .catch((error) => {
        if (!cancelled) {
          setTables([]);
          setMetaError(error.message);
        }
      })
      .finally(() => {
        if (!cancelled) setTablesLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeDsId, schema, api, metaVersion]);

  React.useEffect(() => {
    loadStats();
  }, [api]);

  React.useEffect(() => {
    if (rightTab === 'history') loadHistory();
    if (rightTab === 'knowledge') loadKnowledge();
    if (rightTab === 'assets') loadAssets();
    if (rightTab === 'semantic') loadSemantic();
  }, [rightTab, rightOpen, api]);

  async function loadStats() {
    try {
      setStats(await api.stats());
    } catch {
      setStats(null);
    }
  }

  async function loadOps() {
    setOpsLoading(true);
    setOpsError('');
    try {
      setOps(await api.opsOverview());
    } catch (error) {
      setOpsError(error.message);
    } finally {
      setOpsLoading(false);
    }
  }

  async function runAllBenchmarks() {
    if (opsRunningBenchmarks) return;
    setOpsRunningBenchmarks(true);
    try {
      const result = await api.runAllBenchmarks();
      showToast(`SRE 基准完成：成功 ${result.succeeded}，失败 ${result.failed}`, result.failed ? 'error' : 'success');
      await loadOps();
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setOpsRunningBenchmarks(false);
    }
  }

  async function loadRsi() {
    setRsiLoading(true);
    setRsiError('');
    try {
      setRsiOverview(await api.rsiOverview());
    } catch (error) {
      setRsiError(error.message);
    } finally {
      setRsiLoading(false);
    }
  }

  async function startRsi() {
    if (rsiRunning) return;
    setRsiRunning(true);
    setRsiError('');
    try {
      const detail = await api.rsiStart({ goal: 'Evolve DataAgent harness with replay', generations: 10, populationSize: 4 });
      setRsiDetail(detail);
      setRsiOverview(await api.rsiOverview());
      showToast(`RSI 完成 10 代，最佳 ${detail.best?.name || 'candidate'}`, 'success');
    } catch (error) {
      setRsiError(error.message);
      showToast(error.message, 'error');
    } finally {
      setRsiRunning(false);
    }
  }

  async function fetchEvolutionData(preferredId, view = evolutionView) {
    const seq = ++evolutionRequestRef.current;
    let nextPage = view.page || 0;
    const queryPage = (page) => api.evolutionProposalsPage({
      status: view.status === 'ALL' ? undefined : view.status,
      kind: view.kind || undefined,
      q: view.q || undefined,
      page,
      size: EVOLUTION_PAGE_SIZE,
    });
    const [overview, first, metrics] = await Promise.all([
      api.evolutionOverview(), queryPage(nextPage), api.evolutionMetrics(),
    ]);
    let pageResult = first;
    // Decisions can shorten a filtered queue: step back to the last non-empty page.
    if (!pageResult.items.length && pageResult.totalElements > 0 && nextPage >= pageResult.totalPages) {
      nextPage = Math.max(0, pageResult.totalPages - 1);
      pageResult = await queryPage(nextPage);
    }
    if (seq !== evolutionRequestRef.current) return;
    const list = Array.isArray(pageResult.items) ? pageResult.items : [];
    setEvolutionOverview(overview);
    setEvolutionMetrics(metrics);
    setEvolutionProposals(list);
    setEvolutionPageInfo(pageResult);
    setEvolutionView((current) => ({ ...current, page: pageResult.page }));
    setEvolutionSelectedId((current) => {
      const wanted = preferredId === undefined ? current : preferredId;
      return list.some((item) => item.id === wanted) ? wanted : (list[0]?.id || '');
    });
  }

  async function loadEvolution() {
    setEvolutionLoading(true);
    setEvolutionError('');
    try {
      await fetchEvolutionData(undefined);
    } catch (error) {
      setEvolutionError(error.message);
    } finally {
      setEvolutionLoading(false);
    }
  }

  async function changeEvolutionView(patch) {
    const next = { ...evolutionView, page: 0, ...patch };
    setEvolutionView(next);
    setEvolutionLoading(true);
    setEvolutionError('');
    try {
      await fetchEvolutionData('', next);
    } catch (error) {
      setEvolutionError(error.message);
    } finally {
      setEvolutionLoading(false);
    }
  }

  async function runEvolutionAction(id, action, body = {}) {
    if (evolutionBusy) return;
    setEvolutionBusy(action);
    setEvolutionError('');
    try {
      let updated;
      if (action === 'validate') updated = await api.validateEvolutionProposal(id);
      else {
        // Server-side CAS: a decision carries the version the reviewer actually saw.
        const current = evolutionProposals.find((item) => item.id === id);
        const guarded = { ...body, expectedLockVersion: current?.lockVersion ?? null };
        if (action === 'accept') updated = await api.acceptEvolutionProposal(id, guarded);
        else if (action === 'reject') updated = await api.rejectEvolutionProposal(id, guarded);
        else if (action === 'rollback') updated = await api.rollbackEvolutionProposal(id, guarded);
      }
      if (!updated) throw new Error(`未知的演进操作：${action}`);
      await fetchEvolutionData(id);
      if (action === 'validate') {
        const passed = updated.validationStatus === 'PASSED';
        showToast(
          passed
            ? '只读预检通过，请审阅补丁后决定是否采纳。'
            : `只读预检未通过：${updated.validationMessage || '请检查数据源与 SQL'}`,
          passed ? 'success' : 'error',
        );
      } else if (action === 'accept') {
        showToast(updated.status === 'PARTIAL' ? '已部分采纳：仅应用选中的补丁。' : '已采纳并写入修订历史。', 'success');
      } else if (action === 'reject') {
        showToast('提案已驳回，原因已记录。', 'success');
      } else if (action === 'rollback') {
        showToast('已回滚到采纳前状态，并保留回滚修订。', 'success');
      }
    } catch (error) {
      setEvolutionError(error.message);
      showToast(error.message, 'error');
      if (error.code === 'EVOLUTION_CONFLICT' || error.code === 'EVOLUTION_STALE_VALIDATION'
        || error.code === 'EVOLUTION_NOT_VALIDATED' || error.code === 'EVOLUTION_ROLLBACK_CONFLICT'
        || error.code === 'EVOLUTION_VERSION_CONFLICT') {
        await fetchEvolutionData(id).catch(() => {});
      }
    } finally {
      setEvolutionBusy('');
    }
  }

  async function loadEtl() {
    setEtlLoading(true);
    setEtlError('');
    try {
      const [overview, workflows] = await Promise.all([api.etlOverview(), api.etlWorkflows()]);
      setEtlOverview(overview);
      setEtlWorkflows(workflows || []);
      const selected = etlSelected && workflows.some((item) => item.id === etlSelected)
        ? etlSelected : workflows?.[0]?.id;
      if (selected) {
        setEtlSelected(selected);
        const [graph, analysis] = await Promise.all([api.etlGraph(selected), api.etlAnalysis(selected)]);
        setEtlGraph(graph);
        setEtlAnalysis(analysis);
      }
    } catch (error) {
      setEtlError(error.message);
    } finally {
      setEtlLoading(false);
    }
  }

  async function loadEtlWorkflow(id) {
    setEtlSelected(id);
    setEtlLoading(true);
    setEtlError('');
    try {
      const [graph, analysis] = await Promise.all([api.etlGraph(id), api.etlAnalysis(id)]);
      setEtlGraph(graph);
      setEtlAnalysis(analysis);
    } catch (error) {
      setEtlError(error.message);
    } finally {
      setEtlLoading(false);
    }
  }

  async function loadEtlLineage() {
    if (!etlTable.trim()) return;
    setEtlLoading(true);
    setEtlError('');
    try {
      setEtlLineage(await api.etlLineage(etlTable.trim(), 'downstream', 10));
    } catch (error) {
      setEtlError(error.message);
    } finally {
      setEtlLoading(false);
    }
  }

  React.useEffect(() => {
    if (!etlOpen) return undefined;
    loadEtl();
    return undefined;
  }, [etlOpen, api]);

  React.useEffect(() => {
    if (!opsOpen) return undefined;
    loadOps();
    const timer = window.setInterval(loadOps, 5000);
    return () => window.clearInterval(timer);
  }, [opsOpen, api]);

  async function loadHistory(query = historyQuery) {
    setHistoryLoading(true);
    try {
      const payload = await api.history({ size: 30, q: query });
      setHistory((payload?.items || []).filter(
        (item) => item.userId !== 'benchmark' && item.userId !== 'optimizer',
      ));
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setHistoryLoading(false);
    }
  }

  async function loadKnowledge(query = knowledgeQuery) {
    setKnowledgeLoading(true);
    try {
      const payload = await api.knowledge({ size: 30, q: query });
      setKnowledge(payload?.items || []);
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setKnowledgeLoading(false);
    }
  }

  async function loadAssets(query = assetQuery) {
    setAssetsLoading(true);
    try {
      const payload = await api.sqlAssets({ size: 40, q: query, datasourceId: activeDsId || undefined });
      setSqlAssets(payload?.items || []);
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setAssetsLoading(false);
    }
  }

  async function loadSemantic(query = semanticQuery) {
    setSemanticLoading(true);
    try {
      const [overview, entities, metrics, terms, relationships, verified, memoryItems, candidates] = await Promise.all([
        api.semanticOverview(),
        api.semanticEntities(query),
        api.semanticMetrics(query),
        api.semanticTerms(query),
        api.semanticRelationships(query),
        api.verifiedQueries(query),
        api.memories(query),
        api.memoryCandidates('PENDING'),
      ]);
      setSemanticOverview(overview);
      setSemanticEntities(entities || []);
      setSemanticMetrics(metrics || []);
      setSemanticTerms(terms || []);
      setSemanticRelationships(relationships || []);
      setVerifiedQueries(verified || []);
      setMemories(memoryItems || []);
      setMemoryCandidates(candidates || []);
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setSemanticLoading(false);
    }
  }

  async function validateVerifiedQuery(id) {
    try {
      const result = await api.validateVerifiedQuery(id);
      showToast(result.success
        ? `验证通过：${result.rowCount} 行 / ${formatDuration(result.durationMs)}`
        : `验证失败：${result.message || '未知错误'}`, result.success ? 'success' : 'error');
      await loadSemantic();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function archiveMemory(id) {
    try {
      await api.archiveMemory(id);
      showToast('记忆已归档。', 'success');
      await loadSemantic();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function approveMemoryCandidate(id, force = false) {
    try {
      const result = await api.approveMemoryCandidate(id, {
        force,
        reviewedBy: 'studio',
      });
      if (result.approved) {
        showToast('候选已入库。', 'success');
      } else {
        showToast(`检测到 ${result.conflicts?.length || 0} 条冲突记忆，确认后可强制通过。`, 'error');
      }
      await loadSemantic();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function rejectMemoryCandidate(id) {
    try {
      await api.rejectMemoryCandidate(id, { reviewedBy: 'studio', reason: '人工审核拒绝' });
      showToast('候选已拒绝。', 'success');
      await loadSemantic();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  async function runSemanticSync() {
    if (semanticSyncing) return;
    setSemanticSyncing(true);
    try {
      const run = await api.semanticSync();
      showToast(run.status === 'SUCCESS'
        ? `同步完成：新增 ${run.createdLinks}，更新 ${run.updatedLinks}，清理 ${run.removedLinks}`
        : `同步失败：${run.message || '未知错误'}`, run.status === 'SUCCESS' ? 'success' : 'error');
      await loadSemantic();
      await loadStats();
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setSemanticSyncing(false);
    }
  }

  async function runSemanticDesign() {
    if (!designIdea.trim() || designing) return;
    setDesigning(true);
    try {
      const result = await api.semanticDesign({
        idea: designIdea.trim(),
        domain: semanticEntities.find((entity) => entity.domain)?.domain || null,
        datasourceId: activeDsId || null,
      });
      setDesignResult(result);
      showToast('设计思路已生成，可复制 Prompt 交给 DSH 继续完善。', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setDesigning(false);
    }
  }

  async function saveCurrentSqlAsset(form) {
    try {
      await api.saveSqlAsset({
        sql: form.sql,
        businessProblem: form.businessProblem,
        domain: form.domain,
        tags: form.tags,
        datasourceId: activeDsId || null,
      });
      setSaveAssetOpen(false);
      showToast('SQL 已缓存到团队资产库。', 'success');
      await loadAssets();
      await loadStats();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function updateTabSql(value) {
    setTabs((current) => current.map((tab) => (
      tab.id === activeTabId ? { ...tab, sql: value, dirty: true } : tab
    )));
  }

  function addTab(sql = DEFAULT_SQL, title = null) {
    if (tabs.length >= 8) {
      showToast('最多同时打开 8 个查询页。', 'error');
      return;
    }
    const tab = { id: uid(), title: title || nextTabTitle(tabs), sql, dirty: false };
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
  }

  function openSql(sql, title = '历史 SQL') {
    if (!sql) return;
    if (tabs.length >= 8) {
      showToast('最多同时打开 8 个查询页。', 'error');
      return;
    }
    const tab = { id: uid(), title: title.length > 24 ? `${title.slice(0, 24)}…` : title, sql, dirty: false };
    setTabs((current) => [...current, tab]);
    setActiveTabId(tab.id);
    showToast('已在新查询页打开。');
  }

  function closeTab(tabId) {
    setTabs((current) => {
      const index = current.findIndex((tab) => tab.id === tabId);
      if (index < 0) return current;
      const next = current.filter((tab) => tab.id !== tabId);
      if (!next.length) {
        const fresh = { id: uid(), title: '查询 1', sql: DEFAULT_SQL, dirty: false };
        setActiveTabId(fresh.id);
        return [fresh];
      }
      if (tabId === activeTabId) {
        setActiveTabId(next[Math.max(0, index - 1)].id);
      }
      return next;
    });
  }

  async function ensureReady() {
    if (!activeDsId) {
      showToast('请先选择一个数据源。', 'error');
      return false;
    }
    if (!activeTab?.sql?.trim()) {
      showToast('SQL 不能为空。', 'error');
      return false;
    }
    return true;
  }

  async function runSql() {
    if (!(await ensureReady()) || busy) return;
    setBusy('execute');
    setMessage('');
    setResultTab('data');
    try {
      const payload = await api.execute({
        datasourceId: activeDsId,
        sql: activeTab.sql,
        maxRows: 500,
        includePlan: true,
      });
      setResult(payload);
      setPlan(payload.plan || null);
      if (payload.status === 'ERROR') {
        setMessage(payload.message || 'SQL 执行失败');
        setResultTab('messages');
      }
      setTabs((current) => current.map((tab) => (
        tab.id === activeTabId ? { ...tab, dirty: false } : tab
      )));
      loadStats();
      if (rightTab === 'history') loadHistory();
    } catch (error) {
      setMessage(error.message);
      setResultTab('messages');
      showToast(error.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function explainSql() {
    if (!(await ensureReady()) || busy) return;
    setBusy('explain');
    setMessage('');
    setResult(null);
    try {
      const payload = await api.explain({ datasourceId: activeDsId, sql: activeTab.sql });
      setPlan(payload.plan);
      setResultTab('plan');
      loadStats();
    } catch (error) {
      setMessage(error.message);
      setResultTab('messages');
      showToast(error.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function analyzeSql() {
    if (!(await ensureReady()) || busy) return;
    setBusy('analyze');
    setMessage('');
    setRightTab('assistant');
    setRightOpen(true);    try {
      const payload = await api.analyze({
        datasourceId: activeDsId,
        sql: activeTab.sql,
        includePlan: true,
      });
      setAnalysis(payload);
      if (payload.plan) {
        setPlan(payload.plan);
        setResultTab('plan');
      }
      if (!candidateSql) setCandidateSql('');
      showToast('分析完成，已结合执行计划给出检查项。', 'success');
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setBusy('');
    }
  }

  async function compareSql() {
    if (!candidateSql.trim()) {
      showToast('请先填写候选 SQL。', 'error');
      return;
    }
    if (busy) return;
    setBusy('compare');
    try {
      const payload = await api.compare({
        datasourceId: activeDsId,
        originalSql: activeTab.sql,
        candidateSql,
        runs: 2,
        execute: true,
        notes: 'DataAgent Studio 对比',
      });
      setComparison(payload);
      setRightTab('assistant');
      setRightOpen(true);
      showToast(`对比完成：${verdictLabel(payload.verdict)}`, payload.verdict === 'FASTER' ? 'success' : 'info');
      loadStats();
      if (rightTab === 'history') loadHistory();
    } catch (error) {
      showToast(error.message, 'error');
    } finally {
      setBusy('');
    }
  }

  function applyFormat() {
    updateTabSql(formatSql(activeTab.sql));
    showToast('已格式化当前 SQL。');
  }

  async function handleCopy(text, label = '已复制') {
    try {
      await copyText(text);
      showToast(label, 'success');
    } catch (error) {
      showToast(`复制失败：${error.message}`, 'error');
    }
  }

  async function toggleTable(table) {
    const key = `${table.schema}.${table.name}`;
    if (expandedTable === key) {
      setExpandedTable('');
      return;
    }
    setExpandedTable(key);
    if (!tableDetails[key]) {
      setTableDetails((current) => ({ ...current, [key]: { loading: true } }));
      try {
        const detail = await api.table(activeDsId, table.schema || schema, table.name);
        setTableDetails((current) => ({ ...current, [key]: { detail } }));
      } catch (error) {
        setTableDetails((current) => ({ ...current, [key]: { error: error.message } }));
      }
    }
  }

  function insertText(text) {
    if (!activeTab) return;
    const editor = editorRef.current;
    if (!editor) {
      updateTabSql(`${activeTab.sql}${activeTab.sql.endsWith(' ') ? '' : ' '}${text}`);
      return;
    }
    const start = editor.selectionStart ?? activeTab.sql.length;
    const end = editor.selectionEnd ?? start;
    const next = `${activeTab.sql.slice(0, start)}${text}${activeTab.sql.slice(end)}`;
    updateTabSql(next);
    window.requestAnimationFrame(() => {
      editor.focus();
      const position = start + text.length;
      editor.setSelectionRange(position, position);
    });
  }

  function insertTable(table) {
    const full = `${table.schema ? `${quoteIdent(table.schema)}.` : ''}${quoteIdent(table.name)}`;
    insertText(full);
  }

  function openSolve(item) {
    setSolveTarget({
      item,
      title: item.problem || 'SQL 优化记录',
      problem: item.problem || '',
      rootCause: '',
      optimizationSteps: '',
      optimizedSql: '',
      tags: item.tags || '',
      afterDurationMs: '',
    });
  }

  async function submitSolve(form) {
    if (!solveTarget) return;
    try {
      await api.solve(solveTarget.item.id, {
        title: form.title,
        problem: form.problem,
        rootCause: form.rootCause,
        optimizationSteps: form.optimizationSteps,
        optimizedSql: form.optimizedSql,
        tags: form.tags,
        afterDurationMs: form.afterDurationMs ? Number(form.afterDurationMs) : null,
      });
      setSolveTarget(null);
      showToast('已沉淀到团队知识库。', 'success');
      loadHistory();
      loadKnowledge();
      loadStats();
    } catch (error) {
      showToast(error.message, 'error');
    }
  }

  function handleEditorKeyDown(event) {
    if (event.key === 'Tab') {
      event.preventDefault();
      insertText('  ');
      return;
    }
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      event.preventDefault();
      runSql();
    }
    if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key === 'Enter') {
      event.preventDefault();
      explainSql();
    }
  }

  function handleEditorScroll(event) {
    if (gutterRef.current) {
      gutterRef.current.scrollTop = event.currentTarget.scrollTop;
    }
  }

  const errorCount = message ? 1 : 0;
  const canRun = Boolean(activeDsId) && Boolean(activeTab?.sql?.trim());

  return (
    <div className="da-app" data-theme={theme}>
      <style>{css}</style>

      <header className="da-header" key={theme}>
        <div className="da-brand">
          <div className="da-logo"><DataAgentIcon size={20} /></div>
          <div>
            <div className="da-brand-name">DataAgent Studio</div>
            <div className="da-brand-sub">Cloud SQL Workspace</div>
          </div>
        </div>

        <div className="da-header-spacer" />

        <div className="da-ds-select" title={connError || (activeDs ? activeDs.description : '选择数据源')}>
          <span className={`da-dot ${activeDs ? '' : 'off'}`} />
          <select
            value={activeDsId}
            onChange={(event) => setActiveDsId(event.target.value)}
            aria-label="选择数据源"
          >
            {!datasources.length ? <option value="">{loadingDs ? '加载连接…' : '未配置连接'}</option> : null}
            {datasources.map((item) => (
              <option key={item.id} value={item.id}>{item.name} · {item.dialect}</option>
            ))}
          </select>
          <button className="da-icon-btn" onClick={() => setConnectionOpen(true)} title="新增云连接">
            <Icon name="plus" size={14} />
          </button>
        </div>

        <div className="da-top-actions">
          <span className="da-readonly" title="云端执行网关默认只允许只读查询">
            <Icon name="lock" size={11} /> 只读
          </span>
          <button
            className="da-icon-btn"
            onClick={() => { setRightTab('assistant'); setRightOpen((value) => !value); }}
            title="切换右侧面板"
          >
            <Icon name="panel" size={15} />
          </button>
          <button
            className="da-icon-btn"
            onClick={() => setTheme((value) => (value === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={15} />
          </button>
          <button className="da-icon-btn" onClick={() => setEtlOpen(true)} title="数据血缘 / ETL / DolphinScheduler">
            <Icon name="plan" size={15} />
          </button>
          <button className="da-icon-btn" onClick={() => { setRsiOpen(true); if (!rsiOverview) loadRsi(); }} title="RSI：十代 harness 自我演进">
            <Icon name="sparkles" size={15} />
          </button>
          <button
            className="da-icon-btn"
            onClick={() => { setEvolutionOpen(true); loadEvolution(); }}
            title="自进化：反馈 → 提案 → 只读预检 → 人工采纳 / 回滚"
          >
            <Icon name="history" size={15} />
          </button>
          <button className="da-icon-btn" onClick={() => setOpsOpen(true)} title="运维可观测 / SRE 基准">
            <Icon name="chart" size={15} />
          </button>
          <button className="da-icon-btn" onClick={() => setSettingsOpen(true)} title="设置">
            <Icon name="settings" size={15} />
          </button>
        </div>
      </header>

      <div className="da-body">
        <aside className="da-left">
          <div className="da-side-head">
            <span className="da-section-label">对象浏览器</span>
            <div className="da-side-actions">
              <button
                className="da-icon-btn"
                title="刷新元数据"
                onClick={() => setMetaVersion((value) => value + 1)}
              >
                <Icon name="refresh" size={13} />
              </button>
              <button className="da-icon-btn" title="新增连接" onClick={() => setConnectionOpen(true)}>
                <Icon name="plus" size={14} />
              </button>
            </div>
          </div>

          <div className="da-search">
            <Icon name="search" size={13} />
            <input
              value={tableFilter}
              onChange={(event) => setTableFilter(event.target.value)}
              placeholder="搜索表 / 视图"
              aria-label="搜索表"
            />
            {tableFilter ? (
              <button className="da-icon-btn" style={{ height: 20, minWidth: 20, padding: 0 }} onClick={() => setTableFilter('')}>
                <Icon name="close" size={11} />
              </button>
            ) : null}
          </div>

          {schemas.length ? (
            <select className="da-schema-select" value={schema} onChange={(event) => setSchema(event.target.value)} aria-label="选择 schema">
              {schemas.map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          ) : null}

          <div className="da-tree">
            {metaError ? <div className="da-error-box">{metaError}</div> : null}
            {tablesLoading ? (
              <div className="da-tree-empty"><Icon name="refresh" size={14} className="da-spin" /> 正在读取元数据…</div>
            ) : null}
            {!tablesLoading && !filteredTables.length ? (
              <div className="da-tree-empty">
                {connError ? '云服务不可达，请检查设置。' : (tables.length ? '没有匹配的表。' : '当前 schema 没有表。')}
              </div>
            ) : null}
            {filteredTables.map((table) => {
              const key = `${table.schema}.${table.name}`;
              const open = expandedTable === key;
              const cached = tableDetails[key];
              return (
                <div className="da-table-node" key={key}>
                  <button
                    className={`da-table-row ${open ? 'open selected' : ''}`}
                    onClick={() => toggleTable(table)}
                    onDoubleClick={() => {
                      insertText(`SELECT *\nFROM ${table.schema ? `${quoteIdent(table.schema)}.` : ''}${quoteIdent(table.name)}\nLIMIT 100`);
                    }}
                    title={`${table.schema}.${table.name} · 双击插入查询`}
                  >
                    <Icon name="chevron" size={11} className="da-chevron" />
                    <Icon name="table" size={13} />
                    <span className="da-table-name">{table.name}</span>
                    <span className="da-table-kind">{table.type === 'VIEW' ? 'view' : ''}</span>
                  </button>
                  {open ? (
                    <div className="da-columns">
                      {!cached || cached.loading ? (
                        <div className="da-tree-empty" style={{ padding: '6px 4px', textAlign: 'left' }}>加载列…</div>
                      ) : null}
                      {cached?.error ? <div className="da-error-box">{cached.error}</div> : null}
                      {cached?.detail?.columns?.map((column) => (
                        <button
                          className="da-column"
                          key={column.name}
                          onClick={() => insertText(quoteIdent(column.name))}
                          title={`${column.name} · ${column.typeName} · 点击插入列名`}
                        >
                          <Icon name="column" size={10} />
                          <span className="da-col-name">{column.name}</span>
                          <span className="da-col-type">{column.typeName}</span>
                          {column.primaryKey ? <span className="da-pk">PK</span> : null}
                        </button>
                      ))}
                      {cached?.detail ? (
                        <button
                          className="da-btn small ghost"
                          style={{ margin: '4px 0 0 4px' }}
                          onClick={() => {
                            insertText(`SELECT *\nFROM ${table.schema ? `${quoteIdent(table.schema)}.` : ''}${quoteIdent(table.name)}\nLIMIT 100`);
                          }}
                        >
                          <Icon name="plus" size={10} /> 查询 100 行
                        </button>
                      ) : null}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>

          <div className="da-left-foot">
            <span>{tableCount} 张表</span>
            <span>{activeDs?.dialect || '—'}</span>
          </div>
        </aside>

        <main className="da-center">
          <div className="da-tabs">
            {tabs.map((tab) => (
              <button
                key={tab.id}
                className={`da-tab ${tab.id === activeTabId ? 'active' : ''}`}
                onClick={() => setActiveTabId(tab.id)}
              >
                <span className="da-tab-label">{tab.title}{tab.dirty ? ' •' : ''}</span>
                <span
                  className="da-tab-close"
                  role="button"
                  tabIndex={0}
                  onClick={(event) => { event.stopPropagation(); closeTab(tab.id); }}
                  onKeyDown={(event) => { if (event.key === 'Enter') { event.stopPropagation(); closeTab(tab.id); } }}
                  title="关闭"
                >
                  <Icon name="close" size={10} />
                </span>
              </button>
            ))}
            <button className="da-tab-add" onClick={() => addTab()} title="新建查询">
              <Icon name="plus" size={14} />
            </button>
          </div>

          <div className="da-editor-head">
            <div className="da-toolbar-group">
              <button className="da-btn primary" onClick={runSql} disabled={!canRun || busy === 'execute'}>
                <Icon name={busy === 'execute' ? 'refresh' : 'play'} size={12} className={busy === 'execute' ? 'da-spin' : ''} />
                {busy === 'execute' ? '执行中' : '运行'}
                <span className="da-kbd">Ctrl↵</span>
              </button>
              <button className="da-btn" onClick={explainSql} disabled={!canRun || Boolean(busy)} title="仅获取执行计划，不执行查询">
                <Icon name={busy === 'explain' ? 'refresh' : 'plan'} size={12} className={busy === 'explain' ? 'da-spin' : ''} />
                执行计划
              </button>
              <button className="da-btn accent" onClick={analyzeSql} disabled={!canRun || Boolean(busy)} title="静态规则 + 执行计划 + DSH 优化提示词">
                <Icon name={busy === 'analyze' ? 'refresh' : 'sparkles'} size={12} className={busy === 'analyze' ? 'da-spin' : ''} />
                AI 优化
              </button>
            </div>
            <div className="da-toolbar-sep" />
            <div className="da-toolbar-group">
              <button className="da-icon-btn" onClick={applyFormat} title="格式化 SQL">
                <Icon name="format" size={14} />
              </button>
              <button className="da-icon-btn" onClick={() => handleCopy(activeTab?.sql || '')} title="复制 SQL">
                <Icon name="copy" size={14} />
              </button>
            </div>
            <div className="da-editor-meta">
              <span>{activeTab?.sql?.split('\n').length || 0} 行</span>
              <span>{activeTab?.sql?.length || 0} 字符</span>
              <span className="da-readonly"><Icon name="lock" size={10} /> 云端只读</span>
            </div>
          </div>

          <div className="da-editor-shell">
            <div className="da-gutter" ref={gutterRef}>
              <div className="da-gutter-inner">
                {Array.from({ length: Math.max(1, (activeTab?.sql || '').split('\n').length) }, (_, index) => index + 1).join('\n')}
              </div>
            </div>
            <textarea
              ref={editorRef}
              className="da-editor"
              value={activeTab?.sql || ''}
              onChange={(event) => updateTabSql(event.target.value)}
              onKeyDown={handleEditorKeyDown}
              onScroll={handleEditorScroll}
              spellCheck={false}
              placeholder="-- 输入只读 SQL，Ctrl+Enter 运行"
              aria-label="SQL 编辑器"
            />
          </div>

          <ResultsPane
            result={result}
            plan={plan}
            resultTab={resultTab}
            setResultTab={setResultTab}
            message={message}
            errorCount={errorCount}
            busy={busy}
            datasourceName={activeDs?.name}
            onExplain={explainSql}
            onExport={() => downloadCsv(result, activeDs?.name)}
            onCopyJson={() => handleCopy(JSON.stringify(result?.rows || [], null, 2), '结果 JSON 已复制')}
            onCopyPlan={() => handleCopy(plan?.raw || '', '执行计划已复制')}
          />

          <div className="da-sidebar-footer">
            <span className={`da-status-dot ${busy ? 'busy' : activeDs ? '' : 'off'}`} />
            <span>{busy ? '正在请求云服务…' : connError ? '云服务离线' : '云服务已连接'}</span>
            <span style={{ marginLeft: 'auto' }}>{stats ? `今日 ${stats.queriesToday} 次 · P95 ${formatDuration(stats.p95DurationMs)} · 知识 ${stats.knowledgeCount} 条` : '等待统计'}</span>
          </div>
        </main>

        <aside className={`da-right ${rightOpen ? 'open' : ''}`}>
          <div className="da-right-tabs">
            <button className={`da-right-tab ${rightTab === 'assistant' ? 'active' : ''}`} onClick={() => openRight('assistant')}>
              <Icon name="sparkles" size={12} /> AI 优化
            </button>
            <button className={`da-right-tab ${rightTab === 'history' ? 'active' : ''}`} onClick={() => openRight('history')}>
              <Icon name="history" size={12} /> 历史
            </button>
            <button className={`da-right-tab ${rightTab === 'knowledge' ? 'active' : ''}`} onClick={() => openRight('knowledge')}>
              <Icon name="book" size={12} /> 知识库
            </button>
            <button className={`da-right-tab ${rightTab === 'assets' ? 'active' : ''}`} onClick={() => openRight('assets')}>
              <Icon name="database" size={12} /> 资产
            </button>
            <button className={`da-right-tab ${rightTab === 'semantic' ? 'active' : ''}`} onClick={() => openRight('semantic')}>
              <Icon name="plan" size={12} /> 语义
            </button>
            <button className="da-icon-btn" style={{ marginLeft: 'auto' }} onClick={() => setRightOpen(false)} title="收起面板">
              <Icon name="close" size={13} />
            </button>
          </div>

          <div className="da-right-body">
            {rightTab === 'assistant' ? (
              <AssistantPanel
                analysis={analysis}
                comparison={comparison}
                candidateSql={candidateSql}
                setCandidateSql={setCandidateSql}
                onAnalyze={analyzeSql}
                onCompare={compareSql}
                onCopyPrompt={() => handleCopy(analysis?.promptContext || '', 'DSH 优化提示词已复制')}
                onCopySql={handleCopy}
                busy={busy}
                stats={stats}
              />
            ) : null}
            {rightTab === 'history' ? (
              <HistoryPanel
                history={history}
                loading={historyLoading}
                query={historyQuery}
                setQuery={setHistoryQuery}
                onSearch={() => loadHistory()}
                onRefresh={() => loadHistory()}
                onOpen={(item) => openSql(item.sqlText, item.problem || '历史 SQL')}
                onSolve={openSolve}
                stats={stats}
              />
            ) : null}
            {rightTab === 'knowledge' ? (
              <KnowledgePanel
                items={knowledge}
                loading={knowledgeLoading}
                query={knowledgeQuery}
                setQuery={setKnowledgeQuery}
                onSearch={() => loadKnowledge()}
                onRefresh={() => loadKnowledge()}
                openId={openKbId}
                setOpenId={setOpenKbId}
                onOpenSql={(sql) => openSql(sql, '知识库 SQL')}
                onUse={async (item) => {
                  try {
                    await api.useKnowledge(item.id);
                    showToast('引用次数 +1', 'success');
                    loadKnowledge();
                  } catch (error) {
                    showToast(error.message, 'error');
                  }
                }}
                onCopy={handleCopy}
              />
            ) : null}
            {rightTab === 'assets' ? (
              <AssetsPanel
                items={sqlAssets}
                loading={assetsLoading}
                query={assetQuery}
                setQuery={setAssetQuery}
                onSearch={() => loadAssets()}
                onRefresh={() => loadAssets()}
                onOpen={(asset) => openSql(asset.sqlText, asset.businessProblem || 'SQL 资产')}
                onSaveCurrent={() => setSaveAssetOpen(true)}
                onCopy={handleCopy}
              />
            ) : null}
            {rightTab === 'semantic' ? (
              <SemanticPanel
                overview={semanticOverview}
                entities={semanticEntities}
                metrics={semanticMetrics}
                terms={semanticTerms}
                relationships={semanticRelationships}
                verifiedQueries={verifiedQueries}
                memories={memories}
                memoryCandidates={memoryCandidates}
                loading={semanticLoading}
                query={semanticQuery}
                setQuery={setSemanticQuery}
                subTab={semanticSubTab}
                setSubTab={setSemanticSubTab}
                onSearch={() => loadSemantic()}
                onRefresh={() => loadSemantic()}
                onSync={runSemanticSync}
                syncing={semanticSyncing}
                designIdea={designIdea}
                setDesignIdea={setDesignIdea}
                designResult={designResult}
                onDesign={runSemanticDesign}
                designing={designing}
                onCopy={handleCopy}
                onOpenSql={(sql) => openSql(sql, '语义层关联 SQL')}
                onValidateVerified={validateVerifiedQuery}
                onArchiveMemory={archiveMemory}
                onApproveMemoryCandidate={approveMemoryCandidate}
                onRejectMemoryCandidate={rejectMemoryCandidate}
              />
            ) : null}
          </div>
        </aside>
      </div>

      {settingsOpen ? (
        <SettingsModal
          apiBase={apiBase}
          token={token}
          theme={theme}
          onTheme={setTheme}
          onClose={() => setSettingsOpen(false)}
          onSave={(nextBase, nextToken) => {
            setApiBase(nextBase);
            setToken(nextToken);
            setSettingsOpen(false);
            showToast('设置已保存，正在重新连接云服务。', 'success');
          }}
        />
      ) : null}

      {connectionOpen ? (
        <ConnectionModal
          api={api}
          onClose={() => setConnectionOpen(false)}
          onCreated={async (created) => {
            setConnectionOpen(false);
            await loadDatasources();
            if (created?.id) setActiveDsId(created.id);
            showToast('数据源已注册到云端。', 'success');
          }}
        />
      ) : null}

      {solveTarget ? (
        <SolveModal
          target={solveTarget}
          onClose={() => setSolveTarget(null)}
          onSubmit={submitSolve}
          onCopy={handleCopy}
        />
      ) : null}

      {saveAssetOpen ? (
        <SaveAssetModal
          sql={activeTab?.sql || ''}
          onClose={() => setSaveAssetOpen(false)}
          onSubmit={saveCurrentSqlAsset}
        />
      ) : null}

      {etlOpen ? (
        <EtlModal
          overview={etlOverview}
          workflows={etlWorkflows}
          selected={etlSelected}
          graph={etlGraph}
          analysis={etlAnalysis}
          lineage={etlLineage}
          table={etlTable}
          setTable={setEtlTable}
          loading={etlLoading}
          error={etlError}
          onSelect={loadEtlWorkflow}
          onLineage={loadEtlLineage}
          onRefresh={loadEtl}
          onClose={() => setEtlOpen(false)}
        />
      ) : null}

      {opsOpen ? (
        <OpsModal
          data={ops}
          loading={opsLoading}
          error={opsError}
          runningBenchmarks={opsRunningBenchmarks}
          onRefresh={loadOps}
          onRunBenchmarks={runAllBenchmarks}
          onClose={() => setOpsOpen(false)}
        />
      ) : null}

      {rsiOpen ? (
        <RsiModal
          overview={rsiOverview}
          detail={rsiDetail}
          loading={rsiLoading}
          running={rsiRunning}
          error={rsiError}
          onRefresh={loadRsi}
          onStart={startRsi}
          onClose={() => setRsiOpen(false)}
        />
      ) : null}

      {evolutionOpen ? (
        <EvolutionModal
          overview={evolutionOverview}
          metrics={evolutionMetrics}
          proposals={evolutionProposals}
          selectedId={evolutionSelectedId}
          setSelectedId={setEvolutionSelectedId}
          loading={evolutionLoading}
          busy={evolutionBusy}
          error={evolutionError}
          view={evolutionView}
          pageInfo={evolutionPageInfo}
          onChangeView={changeEvolutionView}
          onRefresh={loadEvolution}
          onAction={runEvolutionAction}
          onClose={() => setEvolutionOpen(false)}
        />
      ) : null}

      {toast ? <div className={`da-toast ${toast.type}`}>{toast.message}</div> : null}
    </div>
  );
}

function ResultsPane({
  result, plan, resultTab, setResultTab, message, errorCount, busy,
  datasourceName, onExplain, onExport, onCopyJson, onCopyPlan,
}) {
  const hasResult = Boolean(result);
  const columns = result?.columns || [];
  return (
    <section className="da-results">
      <div className="da-result-tabs">
        <button className={`da-rtab ${resultTab === 'data' ? 'active' : ''}`} onClick={() => setResultTab('data')}>
          数据 {result ? <span className="da-count">{result.rowCount}</span> : null}
        </button>
        <button className={`da-rtab ${resultTab === 'plan' ? 'active' : ''}`} onClick={() => setResultTab('plan')}>
          执行计划 {plan ? <span className="da-count">1</span> : null}
        </button>
        <button className={`da-rtab ${resultTab === 'messages' ? 'active' : ''}`} onClick={() => setResultTab('messages')}>
          消息 {errorCount ? <span className="da-count">{errorCount}</span> : null}
        </button>
        <div className="da-result-actions">
          {result?.rows?.length ? (
            <button className="da-btn small ghost" onClick={onExport} title="导出当前结果为 CSV">
              <Icon name="download" size={12} /> CSV
            </button>
          ) : null}
          {result?.rows?.length ? (
            <button className="da-btn small ghost" onClick={onCopyJson} title="复制结果 JSON">
              <Icon name="copy" size={12} /> JSON
            </button>
          ) : null}
          {plan ? (
            <button className="da-btn small ghost" onClick={onCopyPlan} title="复制原始执行计划">
              <Icon name="copy" size={12} /> 计划
            </button>
          ) : null}
        </div>
      </div>

      {result ? (
        <div className="da-result-meta">
          <span className={`da-status ${result.status === 'ERROR' ? 'error' : 'ok'}`}>
            {result.status === 'ERROR' ? '失败' : '成功'}
          </span>
          <span>耗时 <strong>{formatDuration(result.elapsedMs)}</strong></span>
          <span>取数 <strong>{formatDuration(result.fetchMs)}</strong></span>
          <span><strong>{result.rowCount}</strong> 行</span>
          {result.truncated ? <span className="da-status warn">已截断</span> : null}
          {result.cacheHit ? <span className="da-status ok">缓存命中</span> : null}
          {result.piiMaskedColumns?.length ? <span className="da-status warn">PII 已脱敏</span> : null}
          <span>查询 <span className="da-mono">{String(result.queryId || '').slice(0, 8)}</span></span>
          <span style={{ marginLeft: 'auto' }}>{datasourceName}</span>
        </div>
      ) : null}

      <div className="da-grid-wrap" style={{ display: resultTab === 'data' ? 'block' : 'none' }}>        {hasResult && result.status !== 'ERROR' && columns.length ? (
          <table className="da-grid">
            <thead>
              <tr>
                {columns.map((column, index) => (
                  <th key={`${column.name}_${index}`} title={`${column.name} · ${column.typeName}`}>
                    <span className="da-th-name">{column.label || column.name}</span>
                    <span className="da-th-type">{column.typeName}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {result.rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {columns.map((column, columnIndex) => {
                    const value = row[columnIndex];
                    const isNumber = typeof value === 'number';
                    const isObject = value !== null && typeof value === 'object';
                    const text = value === null || value === undefined ? 'NULL' : (isObject ? JSON.stringify(value) : String(value));
                    return (
                      <td
                        key={`${rowIndex}_${columnIndex}`}
                        className={value === null ? 'null' : isNumber ? 'num' : isObject ? 'json' : ''}
                        title={text.length > 200 ? text.slice(0, 200) + '…' : text}
                      >
                        {text}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <div className="da-empty">
            <div className="da-empty-icon"><Icon name="terminal" size={22} /></div>
            <div className="da-empty-title">{result?.status === 'ERROR' ? '执行失败' : '运行一条查询'}</div>
            <div className="da-empty-text">
              {result?.status === 'ERROR'
                ? result.message
                : '连接由云端统一管理，端侧不保存数据库密码。按 Ctrl+Enter 运行，Ctrl+Shift+Enter 获取执行计划。'}
            </div>
          </div>
        )}
      </div>

      {resultTab === 'plan' ? (
        plan ? <PlanView plan={plan} /> : (
          <div className="da-empty">
            <div className="da-empty-icon"><Icon name="plan" size={22} /></div>
            <div className="da-empty-title">还没有执行计划</div>
            <div className="da-empty-text">执行计划只读，不会真正运行查询。</div>
            <button className="da-btn" onClick={onExplain}><Icon name="plan" size={12} /> 获取执行计划</button>
          </div>
        )
      ) : null}

      {resultTab === 'messages' ? (
        <div className="da-scroll">
          {message || result?.message ? (
            <div className="da-error-box">{message || result?.message}</div>
          ) : null}
          {result ? (
            <div className="da-plan-summary">
              {`queryId: ${result.queryId || '—'}\nstatus: ${result.status || '—'}\nelapsedMs: ${result.elapsedMs ?? '—'}\nfetchMs: ${result.fetchMs ?? '—'}\nrowCount: ${result.rowCount ?? 0}\ntruncated: ${result.truncated ? 'true' : 'false'}\ncolumns: ${(result.columns || []).length}\nplan: ${plan ? plan.format : 'not requested'}`}
            </div>
          ) : null}
          {!message && !result ? (
            <div className="da-empty">
              <div className="da-empty-icon"><Icon name="info" size={22} /></div>
              <div className="da-empty-title">消息与校验</div>
              <div className="da-empty-text">这里会显示只读校验、超时、错误信息和查询元数据。所有执行记录都会自动写入云端历史。</div>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

function PlanView({ plan }) {
  const insights = plan.insights || [];
  return (
    <div className="da-plan-view">
      <div className="da-plan-summary">{plan.summary || '执行计划已获取'}</div>
      <div className="da-insights">
        {insights.map((insight, index) => (
          <div className={`da-insight ${String(insight.level || 'info').toLowerCase()}`} key={`${insight.code}_${index}`}>
            <span className="da-sev-dot" />
            <div>
              <div className="da-insight-title">{insight.title}</div>
              <div className="da-insight-detail">{insight.detail}</div>
            </div>
          </div>
        ))}
      </div>
      <details className="da-plan-raw" open>
        <summary>原始执行计划 · {plan.format} · {formatDuration(plan.explainMs)}</summary>
        <pre>{plan.raw || '(empty)'}</pre>
      </details>
    </div>
  );
}

function AssistantPanel({ analysis, comparison, candidateSql, setCandidateSql, onAnalyze, onCompare, onCopyPrompt, onCopySql, busy, stats }) {
  return (
    <div className="da-scroll">
      <div className="da-assistant-intro">
        <div className="da-assistant-title"><Icon name="sparkles" size={15} className="da-spark" /> DSH SQL Copilot</div>
        <div className="da-assistant-text">
          静态检查 + 真实执行计划 + 云端基准对比。把提示词交给 DSH，模型可通过 MCP 工具继续取计划、跑对比、查团队知识库。
        </div>
        <div className="da-assistant-actions">
          <button className="da-btn small accent" onClick={onAnalyze} disabled={Boolean(busy)}>
            <Icon name={busy === 'analyze' ? 'refresh' : 'sparkles'} size={11} className={busy === 'analyze' ? 'da-spin' : ''} />
            分析当前 SQL
          </button>
          {analysis ? (
            <button className="da-btn small ghost" onClick={onCopyPrompt}>
              <Icon name="copy" size={11} /> 复制 DSH 提示词
            </button>
          ) : null}
        </div>
      </div>

      {stats ? (
        <div className="da-compare-result" style={{ marginTop: 10 }}>
          <div className="da-metric">
            <div className="da-metric-label">今日查询</div>
            <div className="da-metric-value">{stats.queriesToday}</div>
          </div>
          <div className="da-metric">
            <div className="da-metric-label">P95 耗时</div>
            <div className="da-metric-value">{formatDuration(stats.p95DurationMs)}</div>
          </div>
          <div className="da-metric">
            <div className="da-metric-label">团队知识</div>
            <div className="da-metric-value">{stats.knowledgeCount}</div>
          </div>
        </div>
      ) : null}

      {analysis ? (
        <>
          <div className="da-section">
            <div className="da-section-head">
              <div className="da-section-title"><Icon name="warning" size={12} /> 检查发现 · {analysis.findings?.length || 0}</div>
              <span className="da-muted" style={{ fontSize: 10 }}>{analysis.dialect}</span>
            </div>
            {(analysis.findings || []).map((finding, index) => (
              <div className="da-finding" key={`${finding.code}_${index}`}>
                <span className={`da-sev ${String(finding.severity || 'info').toLowerCase()}`}>{severityLabel(finding.severity)}</span>
                <div className="da-finding-main">
                  <div className="da-finding-title">{finding.title}</div>
                  <div className="da-finding-detail">{finding.detail}</div>
                  <div className="da-finding-suggest">建议：{finding.suggestion}</div>
                </div>
              </div>
            ))}
          </div>

          {analysis.plan ? (
            <div className="da-section">
              <div className="da-section-head">
                <div className="da-section-title"><Icon name="plan" size={12} /> 计划摘要</div>
              </div>
              <div className="da-plan-summary">{analysis.plan.summary}</div>
            </div>
          ) : null}

          <div className="da-section">
            <div className="da-section-head">
              <div className="da-section-title"><Icon name="terminal" size={12} /> 候选 SQL 基准对比</div>
            </div>
            <div className="da-code-box">
              <textarea
                value={candidateSql}
                onChange={(event) => setCandidateSql(event.target.value)}
                placeholder="粘贴模型改写后的只读 SQL，运行原 SQL 与候选 SQL 的耗时/计划对比"
                spellCheck={false}
              />
              <div className="da-code-actions">
                <button className="da-btn small ghost" onClick={() => onCopySql(candidateSql)} disabled={!candidateSql}>
                  <Icon name="copy" size={10} /> 复制
                </button>
                <button className="da-btn small accent" onClick={onCompare} disabled={!candidateSql.trim() || Boolean(busy)}>
                  <Icon name={busy === 'compare' ? 'refresh' : 'play'} size={10} className={busy === 'compare' ? 'da-spin' : ''} />
                  运行对比
                </button>
              </div>
            </div>

            {comparison ? (
              <>
                <div className="da-compare-result">
                  <div className="da-metric">
                    <div className="da-metric-label">原 SQL</div>
                    <div className="da-metric-value">{formatDuration(comparison.originalMs)}</div>
                  </div>
                  <div className="da-metric">
                    <div className="da-metric-label">候选 SQL</div>
                    <div className="da-metric-value">{formatDuration(comparison.candidateMs)}</div>
                  </div>
                  <div className="da-metric">
                    <div className="da-metric-label">变化</div>
                    <div className={`da-metric-value ${comparison.verdict === 'FASTER' ? 'good' : comparison.verdict === 'SLOWER' ? 'bad' : ''}`}>
                      {comparison.improvementPercent == null ? '—' : `${comparison.improvementPercent > 0 ? '-' : '+'}${Math.abs(comparison.improvementPercent).toFixed(1)}%`}
                    </div>
                  </div>
                </div>
                <div className={`da-status ${comparison.verdict === 'FASTER' ? 'ok' : comparison.verdict === 'SLOWER' ? 'error' : 'warn'}`} style={{ marginTop: 7 }}>
                  {verdictLabel(comparison.verdict)}
                </div>
                <div className="da-warn-box" style={{ marginTop: 8 }}>
                  {(comparison.warnings || []).map((warning, index) => <div key={index}>• {warning}</div>)}
                </div>
              </>
            ) : null}
          </div>

          <details className="da-prompt">
            <summary>查看完整的 DSH 优化提示词（{analysis.promptContext?.length || 0} 字符）</summary>
            <pre>{analysis.promptContext}</pre>
          </details>
        </>
      ) : (
        <div className="da-section">
          <div className="da-empty" style={{ minHeight: 180 }}>
            <div className="da-empty-icon"><Icon name="sparkles" size={22} /></div>
            <div className="da-empty-title">让 DSH 参与优化</div>
            <div className="da-empty-text">
              点击“分析当前 SQL”生成静态检查、执行计划和提示词。然后在 DSH 对话中粘贴提示词，模型会通过
              {' '}dataagent_explain_sql / dataagent_compare_sql / dataagent_search_knowledge 工具闭环验证。
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function HistoryPanel({ history, loading, query, setQuery, onSearch, onRefresh, onOpen, onSolve, stats }) {
  return (
    <div className="da-scroll">
      <div className="da-section-head">
        <div className="da-section-title"><Icon name="history" size={12} /> 最近执行</div>
        <button className="da-icon-btn" onClick={onRefresh} title="刷新历史"><Icon name="refresh" size={13} /></button>
      </div>
      <div className="da-search" style={{ margin: '0 0 10px' }}>
        <Icon name="search" size={12} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') onSearch(); }}
          placeholder="搜索 SQL / 问题 / 标签"
        />
      </div>
      {stats ? (
        <div className="da-list-meta" style={{ marginBottom: 9 }}>
          <span>今日 {stats.queriesToday}</span>
          <span>慢查询 {stats.slowQueries}</span>
          <span>已解决 {stats.solvedQueries}</span>
        </div>
      ) : null}
      {loading ? <div className="da-tree-empty"><Icon name="refresh" size={14} className="da-spin" /> 加载中…</div> : null}
      {!loading && !history.length ? <div className="da-tree-empty">还没有执行历史。运行一条 SQL 后会自动记录。</div> : null}
      {history.map((item) => (
        <div className="da-list-item" key={item.id}>
          <div className="da-list-top">
            <span className={`da-status ${item.status === 'ERROR' ? 'error' : item.solved ? 'ok' : ''}`}>
              {item.kind === 'EXPLAIN' ? '计划' : item.status === 'ERROR' ? '失败' : item.solved ? '已沉淀' : '成功'}
            </span>
            <span className="da-list-title" title={item.sqlText}>{item.problem || item.sqlText.replace(/\s+/g, ' ').slice(0, 52)}</span>
            <span className="da-muted" style={{ fontSize: 10 }}>{formatDuration(item.durationMs)}</span>
          </div>
          <div className="da-list-sub da-mono" title={item.sqlText}>{item.sqlText.replace(/\s+/g, ' ').slice(0, 110)}</div>
          <div className="da-list-meta">
            <span>{formatTime(item.createdAt)}</span>
            <span>{item.datasourceName || item.dialect}</span>
            {item.tags ? <span>{item.tags}</span> : null}
            <span style={{ marginLeft: 'auto', display: 'flex', gap: 5 }}>
              <button className="da-btn small ghost" onClick={() => onOpen(item)}>载入</button>
              <button className="da-btn small ghost" onClick={() => onSolve(item)}>沉淀</button>
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}

function KnowledgePanel({ items, loading, query, setQuery, onSearch, onRefresh, openId, setOpenId, onOpenSql, onUse, onCopy }) {
  return (
    <div className="da-scroll">
      <div className="da-section-head">
        <div className="da-section-title"><Icon name="book" size={12} /> 团队知识库</div>
        <button className="da-icon-btn" onClick={onRefresh} title="刷新知识库"><Icon name="refresh" size={13} /></button>
      </div>
      <div className="da-search" style={{ margin: '0 0 10px' }}>
        <Icon name="search" size={12} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') onSearch(); }}
          placeholder="搜索问题 / SQL / 标签"
        />
      </div>
      {loading ? <div className="da-tree-empty"><Icon name="refresh" size={14} className="da-spin" /> 加载中…</div> : null}
      {!loading && !items.length ? (
        <div className="da-tree-empty">
          还没有知识条目。执行历史里点击“沉淀”，把问题、根因、优化 SQL 与验证结果留在团队知识库。
        </div>
      ) : null}
      {items.map((item) => {
        const open = openId === item.id;
        return (
          <div className="da-kb-card" key={item.id}>
            <div className="da-kb-title">{item.title}</div>
            <div className="da-kb-problem">{item.problem || '暂无问题描述'}</div>
            <div className="da-tags">
              {(item.tags ? item.tags.split(/[,，]/) : []).filter(Boolean).slice(0, 5).map((tag) => (
                <span className="da-tag" key={tag}>{tag}</span>
              ))}
              <span className="da-tag">{item.dialect || 'SQL'}</span>
              <span className="da-tag">引用 {item.usageCount}</span>
            </div>
            <div className="da-kb-actions">
              <button className="da-btn small ghost" onClick={() => setOpenId(open ? '' : item.id)}>
                <Icon name="chevron" size={10} /> {open ? '收起' : '详情'}
              </button>
              <button className="da-btn small ghost" onClick={() => onOpenSql(item.sqlText)}>载入原 SQL</button>
              {item.optimizedSql ? <button className="da-btn small accent" onClick={() => onOpenSql(item.optimizedSql)}>载入优化 SQL</button> : null}
              <button className="da-btn small ghost" onClick={() => onUse(item)}>引用 +1</button>
            </div>
            {open ? (
              <div className="da-kb-detail">
                {item.rootCause ? (
                  <>
                    <div className="da-kb-section-label">根因</div>
                    <div className="da-kb-text">{item.rootCause}</div>
                  </>
                ) : null}
                {item.optimizationSteps ? (
                  <>
                    <div className="da-kb-section-label">优化步骤</div>
                    <div className="da-kb-text">{item.optimizationSteps}</div>
                  </>
                ) : null}
                <div className="da-kb-section-label">原 SQL</div>
                <pre className="da-kb-sql">{item.sqlText}</pre>
                {item.optimizedSql ? (
                  <>
                    <div className="da-kb-section-label">优化 SQL</div>
                    <pre className="da-kb-sql">{item.optimizedSql}</pre>
                  </>
                ) : null}
                <div className="da-kb-section-label">验证</div>
                <div className="da-kb-text">
                  原 {formatDuration(item.beforeDurationMs)} → 后 {formatDuration(item.afterDurationMs)} · {formatTime(item.updatedAt)}
                </div>
                <div className="da-kb-actions">
                  <button className="da-btn small ghost" onClick={() => onCopy(`${item.problem || item.title}\n\n${item.optimizedSql || item.sqlText}`)}>
                    <Icon name="copy" size={10} /> 复制条目
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}

function AssetsPanel({ items, loading, query, setQuery, onSearch, onRefresh, onOpen, onSaveCurrent, onCopy }) {
  return (
    <div className="da-scroll">
      <div className="da-section-head">
        <div className="da-section-title"><Icon name="database" size={12} /> SQL 资产缓存</div>
        <div className="da-side-actions">
          <button className="da-icon-btn" onClick={onRefresh} title="刷新资产"><Icon name="refresh" size={13} /></button>
          <button className="da-btn small accent" onClick={onSaveCurrent}>
            <Icon name="plus" size={10} /> 缓存当前 SQL
          </button>
        </div>
      </div>
      <div className="da-search" style={{ margin: '0 0 10px' }}>
        <Icon name="search" size={12} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') onSearch(); }}
          placeholder="搜索业务问题 / SQL / 标签"
        />
      </div>
      <div className="da-hint" style={{ marginBottom: 9 }}>
        执行过的只读 SQL 自动入缓存；也可把尚未执行、但承载业务问题的 SQL 手工沉淀。
      </div>
      {loading ? <div className="da-tree-empty"><Icon name="refresh" size={14} className="da-spin" /> 加载中…</div> : null}
      {!loading && !items.length ? (
        <div className="da-tree-empty">
          还没有 SQL 资产。运行一条查询，或点击“缓存当前 SQL”记录业务问题。
        </div>
      ) : null}
      {items.map((asset) => (
        <div className="da-kb-card" key={asset.id}>
          <div className="da-kb-title">{asset.businessProblem || '未填写业务问题'}</div>
          <div className="da-list-sub da-mono" title={asset.sqlText}>{asset.sqlText.replace(/\s+/g, ' ').slice(0, 150)}</div>
          <div className="da-list-meta" style={{ marginTop: 6 }}>
            <span>{formatTime(asset.lastSeen)}</span>
            <span>执行 {asset.executionCount}</span>
            <span>均 {formatDuration(asset.avgDurationMs)}</span>
            {asset.knowledgeId ? <span className="da-status ok">已沉淀</span> : null}
          </div>
          <div className="da-tags">
            {(asset.tags ? asset.tags.split(/[,，]/) : []).filter(Boolean).slice(0, 5).map((tag) => (
              <span className="da-tag" key={tag}>{tag}</span>
            ))}
            {asset.domain ? <span className="da-tag">{asset.domain}</span> : null}
            <span className="da-tag">{asset.source}</span>
          </div>
          <div className="da-kb-actions">
            <button className="da-btn small ghost" onClick={() => onOpen(asset)}>载入 SQL</button>
            <button className="da-btn small ghost" onClick={() => onCopy(asset.sqlText, 'SQL 已复制')}>
              <Icon name="copy" size={10} /> 复制
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function SemanticPanel({
  overview, entities, metrics, terms, relationships, verifiedQueries, memories, memoryCandidates, loading, query, setQuery, subTab, setSubTab,
  onSearch, onRefresh, onSync, syncing, designIdea, setDesignIdea, designResult, onDesign,
  designing, onCopy, onOpenSql, onValidateVerified, onArchiveMemory,
  onApproveMemoryCandidate, onRejectMemoryCandidate,
}) {
  const subtabs = [
    ['entities', '实体', entities.length],
    ['metrics', '指标', metrics.length],
    ['terms', '术语', terms.length],
    ['relations', '关系', relationships.length],
    ['verified', '验证', verifiedQueries.length],
    ['memory', '记忆', memories.length],
  ];
  const demoOwned = [...entities, ...metrics, ...terms].some((item) => item.owner === 'demo');
  return (
    <div className="da-scroll">
      <div className="da-section-head">
        <div className="da-section-title"><Icon name="plan" size={12} /> 业务语义层</div>
        <div className="da-side-actions">
          <button className="da-icon-btn" onClick={onRefresh} title="刷新语义层"><Icon name="refresh" size={13} /></button>
          <button className="da-btn small accent" onClick={onSync} disabled={syncing}>
            <Icon name={syncing ? 'refresh' : 'check'} size={10} className={syncing ? 'da-spin' : ''} />
            {syncing ? '同步中' : '同步知识'}
          </button>
        </div>
      </div>

      {demoOwned ? (
        <div className="da-warn-box">
          当前包含 owner=demo 的示例口径（DRAFT）。正式使用前请通过 API/DSH 更新为团队确认的业务定义，并把 status 改为 ACTIVE。
        </div>
      ) : null}

      {overview ? (
        <div className="da-sem-stats">
          <div><span>实体</span><strong>{overview.entities}</strong></div>
          <div><span>指标</span><strong>{overview.metrics}</strong></div>
          <div><span>术语</span><strong>{overview.terms}</strong></div>
          <div><span>关联</span><strong>{overview.links}</strong></div>
        </div>
      ) : null}

      <div className="da-design-box">
        <div className="da-section-title"><Icon name="sparkles" size={12} /> 新特性设计助手</div>
        <div className="da-hint" style={{ marginTop: 6 }}>
          描述一个业务想法，语义层会找出相关实体、指标、术语、历史 SQL 与知识条目，生成设计角度和 DSH Prompt。
        </div>
        <textarea
          className="da-input da-design-input"
          value={designIdea}
          onChange={(event) => setDesignIdea(event.target.value)}
          placeholder="例如：新增按城市和渠道拆解的 GMV 看板，支持按周对比"
        />
        <div className="da-kb-actions">
          <button className="da-btn small accent" onClick={onDesign} disabled={!designIdea.trim() || designing}>
            <Icon name={designing ? 'refresh' : 'sparkles'} size={10} className={designing ? 'da-spin' : ''} />
            {designing ? '生成中' : '生成设计思路'}
          </button>
        </div>
      </div>

      {designResult ? (
        <div className="da-design-result">
          <div className="da-section-title"><Icon name="check" size={12} /> 设计输出</div>
          <div className="da-kb-section-label">建议角度</div>
          {designResult.designAngles?.map((angle, index) => (
            <div className="da-design-line" key={index}>• {angle}</div>
          ))}
          <div className="da-kb-section-label">待确认问题</div>
          {designResult.questions?.map((question, index) => (
            <div className="da-design-line" key={index}>? {question}</div>
          ))}
          <div className="da-kb-section-label">风险</div>
          {designResult.risks?.map((risk, index) => (
            <div className="da-design-line risk" key={index}>! {risk}</div>
          ))}
          {designResult.relationships?.length ? (
            <>
              <div className="da-kb-section-label">实体关系</div>
              {designResult.relationships.slice(0, 4).map((relationship) => (
                <div className="da-design-line" key={relationship.id}>
                  • {relationship.fromEntityName} → {relationship.toEntityName}：{relationship.joinCondition}
                </div>
              ))}
            </>
          ) : null}
          {designResult.verifiedQueries?.length ? (
            <>
              <div className="da-kb-section-label">已验证查询</div>
              {designResult.verifiedQueries.slice(0, 3).map((verified) => (
                <button className="da-design-line da-design-link" key={verified.id} onClick={() => onOpenSql(verified.sqlText)}>
                  → {verified.question}
                </button>
              ))}
            </>
          ) : null}
          {designResult.memories?.length ? (
            <>
              <div className="da-kb-section-label">长期记忆</div>
              {designResult.memories.slice(0, 4).map((memory) => (
                <div className="da-design-line" key={memory.id}>
                  • [{memory.kind}] {memory.memoryKey}：{memory.content}
                </div>
              ))}
            </>
          ) : null}
          {designResult.relatedKnowledge?.length ? (
            <>
              <div className="da-kb-section-label">关联知识</div>
              {designResult.relatedKnowledge.slice(0, 4).map((item) => (
                <div className="da-design-line" key={item.id}>• {item.title}</div>
              ))}
            </>
          ) : null}
          {designResult.relatedAssets?.length ? (
            <>
              <div className="da-kb-section-label">关联 SQL 资产</div>
              {designResult.relatedAssets.slice(0, 3).map((asset) => (
                <button
                  className="da-design-line da-design-link"
                  key={asset.id}
                  onClick={() => onOpenSql(asset.sqlText)}
                  title={asset.sqlText}
                >
                  → {asset.businessProblem || asset.sqlText.slice(0, 60)}
                </button>
              ))}
            </>
          ) : null}
          <details className="da-prompt" style={{ marginTop: 8 }}>
            <summary>查看完整设计 Prompt（{designResult.promptContext?.length || 0} 字符）</summary>
            <pre>{designResult.promptContext}</pre>
          </details>
          <div className="da-kb-actions">
            <button className="da-btn small ghost" onClick={() => onCopy(designResult.promptContext || '', '设计 Prompt 已复制')}>
              <Icon name="copy" size={10} /> 复制 Prompt
            </button>
          </div>
        </div>
      ) : null}

      <div className="da-sem-subtabs">
        {subtabs.map(([id, label, count]) => (
          <button key={id} className={subTab === id ? 'active' : ''} onClick={() => setSubTab(id)}>
            {label} <span>{count}</span>
          </button>
        ))}
      </div>
      <div className="da-search" style={{ margin: '0 0 10px' }}>
        <Icon name="search" size={12} />
        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => { if (event.key === 'Enter') onSearch(); }}
          placeholder="搜索实体 / 指标 / 术语"
        />
      </div>

      {loading ? <div className="da-tree-empty"><Icon name="refresh" size={14} className="da-spin" /> 加载中…</div> : null}

      {!loading && subTab === 'entities' ? entities.map((entity) => (
        <div className="da-kb-card" key={entity.id}>
          <div className="da-kb-title">{entity.displayName} <span className="da-muted da-mono" style={{ fontSize: 10 }}>{entity.name}</span> <span className={`da-status ${entity.status === 'ACTIVE' ? 'ok' : 'warn'}`}>{entity.status}</span></div>
          <div className="da-kb-problem">{entity.description || '暂无描述'}</div>
          <div className="da-list-meta">
            {entity.domain ? <span>{entity.domain}</span> : null}
            {entity.physicalTables ? <span className="da-mono">{entity.physicalTables}</span> : null}
          </div>
          {entity.synonyms ? <div className="da-tags"><span className="da-tag">同义词：{entity.synonyms}</span></div> : null}
        </div>
      )) : null}

      {!loading && subTab === 'metrics' ? metrics.map((metric) => (
        <div className="da-kb-card" key={metric.id}>
          <div className="da-kb-title">{metric.displayName} <span className="da-muted da-mono" style={{ fontSize: 10 }}>{metric.name}</span> <span className={`da-status ${metric.status === 'ACTIVE' ? 'ok' : 'warn'}`}>{metric.status}</span></div>
          <div className="da-kb-problem">{metric.businessDefinition || '暂无业务定义'}</div>
          {metric.entityName ? <div className="da-list-meta"><span>实体：{metric.entityName}</span></div> : null}
          {metric.expression ? <pre className="da-kb-sql">{metric.expression}</pre> : null}
          {metric.dimensions ? <div className="da-tags"><span className="da-tag">维度：{metric.dimensions}</span></div> : null}
          {metric.synonyms ? <div className="da-tags"><span className="da-tag">同义词：{metric.synonyms}</span></div> : null}
        </div>
      )) : null}

      {!loading && subTab === 'terms' ? terms.map((term) => (
        <div className="da-kb-card" key={term.id}>
          <div className="da-kb-title">{term.term} <span className={`da-status ${term.status === 'ACTIVE' ? 'ok' : 'warn'}`}>{term.status}</span></div>
          <div className="da-kb-problem">{term.definition || '暂无定义'}</div>
          <div className="da-list-meta">
            {term.relatedEntityName ? <span>实体：{term.relatedEntityName}</span> : null}
            {term.relatedMetricName ? <span>指标：{term.relatedMetricName}</span> : null}
          </div>
          {term.synonyms ? <div className="da-tags"><span className="da-tag">同义词：{term.synonyms}</span></div> : null}
        </div>
      )) : null}

      {!loading && subTab === 'relations' ? relationships.map((relationship) => (
        <div className="da-kb-card" key={relationship.id}>
          <div className="da-kb-title">{relationship.name} <span className="da-status ok">{relationship.relationshipType}</span></div>
          <div className="da-kb-problem">
            {relationship.fromEntityName || relationship.fromEntityId}
            {' → '}
            {relationship.toEntityName || relationship.toEntityId}
          </div>
          <pre className="da-kb-sql">{relationship.joinCondition}</pre>
          {relationship.description ? <div className="da-hint">{relationship.description}</div> : null}
          <div className="da-tags">
            {relationship.status ? <span className="da-tag">{relationship.status}</span> : null}
            {relationship.synonyms ? <span className="da-tag">同义词：{relationship.synonyms}</span> : null}
          </div>
        </div>
      )) : null}

      {!loading && subTab === 'verified' ? verifiedQueries.map((verified) => (
        <div className="da-kb-card" key={verified.id}>
          <div className="da-kb-title">
            {verified.question}
            <span className={`da-status ${verified.status === 'VERIFIED' ? 'ok' : 'warn'}`}>{verified.status}</span>
          </div>
          <pre className="da-kb-sql">{verified.sqlText}</pre>
          <div className="da-list-meta">
            <span>使用 {verified.useCount}</span>
            {verified.lastValidationStatus ? <span>最近 {verified.lastValidationStatus}</span> : <span>未验证</span>}
            {verified.lastDurationMs != null ? <span>{formatDuration(verified.lastDurationMs)}</span> : null}
          </div>
          <div className="da-kb-actions">
            <button className="da-btn small ghost" onClick={() => onOpenSql(verified.sqlText)}>载入 SQL</button>
            <button className="da-btn small accent" onClick={() => onValidateVerified(verified.id)}>
              <Icon name="check" size={10} /> 验证
            </button>
          </div>
        </div>
      )) : null}

      {!loading && subTab === 'memory' && memoryCandidates.length ? (
        <>
          <div className="da-kb-section-label">待审核候选 · {memoryCandidates.length}</div>
          {memoryCandidates.map((candidate) => (
            <div className="da-kb-card" key={candidate.id}>
              <div className="da-kb-title">
                {candidate.memoryKey}
                <span className="da-status warn">PENDING</span>
                <span className="da-tag">{candidate.kind}</span>
              </div>
              <div className="da-kb-problem">{candidate.content}</div>
              <div className="da-list-meta">
                <span>{candidate.scope}{candidate.scopeKey ? `:${candidate.scopeKey}` : ''}</span>
                <span>置信 {candidate.confidence}</span>
                {candidate.reason ? <span>{candidate.reason}</span> : null}
              </div>
              <div className="da-kb-actions">
                <button className="da-btn small accent" onClick={() => onApproveMemoryCandidate(candidate.id, false)}>通过</button>
                <button className="da-btn small ghost" onClick={() => onApproveMemoryCandidate(candidate.id, true)}>强制通过</button>
                <button className="da-btn small ghost" onClick={() => onRejectMemoryCandidate(candidate.id)}>拒绝</button>
              </div>
            </div>
          ))}
        </>
      ) : null}

      {!loading && subTab === 'memory' ? memories.map((memory) => (
        <div className="da-kb-card" key={memory.id}>
          <div className="da-kb-title">
            {memory.memoryKey}
            <span className={`da-status ${memory.status === 'ACTIVE' ? 'ok' : 'warn'}`}>{memory.status}</span>
            <span className="da-tag">{memory.kind}</span>
          </div>
          <div className="da-kb-problem">{memory.content}</div>
          <div className="da-list-meta">
            <span>{memory.scope}{memory.scopeKey ? `:${memory.scopeKey}` : ''}</span>
            <span>置信 {memory.confidence}</span>
            <span>重要 {memory.importance}</span>
            <span>强化 {memory.reinforcementCount}</span>
            {memory.knowledgeId ? <span className="da-status ok">已入知识库</span> : null}
          </div>
          {memory.tags ? <div className="da-tags"><span className="da-tag">{memory.tags}</span></div> : null}
          {memory.status === 'ACTIVE' ? (
            <div className="da-kb-actions">
              <button className="da-btn small ghost" onClick={() => onArchiveMemory(memory.id)}>归档</button>
            </div>
          ) : null}
        </div>
      )) : null}

      {!loading && ((subTab === 'entities' && !entities.length)
        || (subTab === 'metrics' && !metrics.length)
        || (subTab === 'terms' && !terms.length)
        || (subTab === 'relations' && !relationships.length)
        || (subTab === 'verified' && !verifiedQueries.length)
        || (subTab === 'memory' && !memories.length && !memoryCandidates.length)) ? (
        <div className="da-tree-empty">语义层暂无匹配内容。可通过 API 新增，或点击“同步知识”建立关联。</div>
      ) : null}
    </div>
  );
}

function SaveAssetModal({ sql, onClose, onSubmit }) {
  const [form, setForm] = React.useState({
    sql: sql || '',
    businessProblem: '',
    domain: '销售',
    tags: '',
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    setError('');
    if (!form.sql.trim()) {
      setError('SQL 不能为空。');
      return;
    }
    setSaving(true);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="缓存 SQL 到团队资产库"
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="da-btn ghost" onClick={onClose}>取消</button>
          <button className="da-btn primary" onClick={submit} disabled={saving}>
            <Icon name={saving ? 'refresh' : 'database'} size={12} className={saving ? 'da-spin' : ''} /> 保存
          </button>
        </>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      <div className="da-warn-box">
        这里只缓存 SQL 文本和业务问题，不会执行。执行过的 SQL 已自动缓存，手工保存适合“还没跑但值得沉淀”的查询。
      </div>
      <div className="da-field">
        <label className="da-label">业务问题</label>
        <textarea
          className="da-textarea"
          value={form.businessProblem}
          onChange={(event) => update('businessProblem', event.target.value)}
          placeholder="这条 SQL 要回答什么业务问题？例如：按渠道拆解大促 GMV，定位下滑来源。"
        />
      </div>
      <div className="da-form-row">
        <div className="da-field">
          <label className="da-label">业务域</label>
          <input className="da-input" value={form.domain} onChange={(event) => update('domain', event.target.value)} placeholder="销售 / 财务 / 供应链" />
        </div>
        <div className="da-field">
          <label className="da-label">标签</label>
          <input className="da-input" value={form.tags} onChange={(event) => update('tags', event.target.value)} placeholder="GMV,渠道,大促" />
        </div>
      </div>
      <div className="da-field">
        <label className="da-label">SQL</label>
        <textarea className="da-textarea" value={form.sql} onChange={(event) => update('sql', event.target.value)} style={{ minHeight: 140 }} />
      </div>
    </Modal>
  );
}

function EtlModal({ overview, workflows, selected, graph, analysis, lineage, table, setTable,
                   loading, error, onSelect, onLineage, onRefresh, onClose }) {
  const selectedWorkflow = workflows.find((item) => item.id === selected);
  return (
    <Modal
      title="数据血缘 / ETL / DolphinScheduler"
      onClose={onClose}
      wide
      footer={(
        <button className="da-btn ghost" onClick={onRefresh} disabled={loading}>
          <Icon name={loading ? 'refresh' : 'plan'} size={11} className={loading ? 'da-spin' : ''} /> 刷新
        </button>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      <div className="da-ops-hero">
        <div>
          <span className="da-status ok">ETL</span>
          <div className="da-ops-title">端到端任务血缘</div>
          <div className="da-muted">
            {overview ? `${overview.workflows} workflows · ${overview.tasks} tasks · ${overview.dependencyCycles} cycles · ${overview.orphanTasks} orphans` : '读取中…'}
          </div>
        </div>
        <div className="da-ops-hero-right">
          <strong>{overview?.scheduled ?? 0}</strong>
          <span>已排程</span>
        </div>
      </div>

      <div className="da-kb-section-label">DolphinScheduler workflows</div>
      <div className="da-ops-table">
        {workflows.map((workflow) => (
          <button className={`da-ops-row ${workflow.id === selected ? 'active' : ''}`} key={workflow.id}
                  onClick={() => onSelect(workflow.id)} style={{ cursor: 'pointer', textAlign: 'left' }}>
            <span>{workflow.name}<small>{workflow.source} · {workflow.externalId || '—'}</small></span>
            <span>{workflow.scheduleCron || '未排程'}</span>
            <span>{workflow.taskCount} tasks</span>
            <span>↑{workflow.upstreamWorkflowCount} ↓{workflow.downstreamWorkflowCount}</span>
            <span>{workflow.nextRun ? formatTime(workflow.nextRun) : '—'}</span>
          </button>
        ))}
        {!workflows.length ? <div className="da-hint">暂无 ETL workflow。通过 /api/etl/sync/dolphinscheduler 导入。</div> : null}
      </div>

      {graph ? (
        <>
          <div className="da-kb-section-label">任务拓扑 · {selectedWorkflow?.name}</div>
          <div className="da-ops-grid">
            <div className="da-ops-card"><span>任务数</span><strong>{graph.nodes.length}</strong><small>{graph.edges.length} 条依赖</small></div>
            <div className="da-ops-card"><span>调度</span><strong style={{ fontSize: 13 }}>{graph.scheduleCron || '—'}</strong><small>{graph.timezone || '默认时区'}</small></div>
            <div className="da-ops-card"><span>下次运行</span><strong style={{ fontSize: 13 }}>{graph.nextRun ? formatTime(graph.nextRun) : '—'}</strong><small>{graph.topologicalOrder.length} 个拓扑节点</small></div>
            <div className="da-ops-card"><span>源/目标表</span><strong>{graph.sourceTables.length}/{graph.targetTables.length}</strong><small>{graph.cycles.length ? `环: ${graph.cycles.join(', ')}` : '无环'}</small></div>
          </div>
          <div className="da-ops-table">
            {graph.topologicalOrder.map((id, index) => {
              const node = graph.nodes.find((item) => item.id === id);
              const incoming = graph.edges.filter((edge) => edge.to === id);
              const outgoing = graph.edges.filter((edge) => edge.from === id);
              return (
                <div className="da-ops-row" key={id}>
                  <span>{index + 1}. {node?.label || id}<small>{node?.type || 'TASK'}</small></span>
                  <span>上游 {incoming.length}</span>
                  <span>下游 {outgoing.length}</span>
                  <span className="da-mono">{outgoing.map((edge) => edge.conditionType).join(', ') || '—'}</span>
                </div>
              );
            })}
          </div>
          {analysis ? (
            <>
              <div className="da-kb-section-label">端到端分析</div>
              <div className="da-ops-sync">
                <div>
                  <div>关键路径 {analysis.schedule?.criticalPathLength ?? 0} 个任务</div>
                  <div className="da-muted">
                    上游 workflow {analysis.upstreamWorkflows?.length ?? 0} · 下游 {analysis.downstreamWorkflows?.length ?? 0}
                    {analysis.orphanTasks?.length ? ` · 孤立任务 ${analysis.orphanTasks.length}` : ''}
                  </div>
                </div>
                <div className="da-ops-sync-links">
                  {(analysis.sourceTables || []).slice(0, 3).map((item) => <span key={item}>{item}</span>)}
                  <span>→</span>
                  {(analysis.targetTables || []).slice(0, 3).map((item) => <span key={item}>{item}</span>)}
                </div>
              </div>
            </>
          ) : null}
        </>
      ) : null}

      <div className="da-kb-section-label">表级血缘查询</div>
      <div className="da-search" style={{ marginBottom: 8 }}>
        <input className="da-input" value={table} onChange={(event) => setTable(event.target.value)}
               placeholder="ODS_ORDERS" onKeyDown={(event) => { if (event.key === 'Enter') onLineage(); }} />
        <button className="da-btn small accent" onClick={onLineage} disabled={loading}>下游追踪</button>
      </div>
      {lineage ? (
        <div className="da-ops-table">
          {lineage.edges.map((edge, index) => (
            <div className="da-ops-row" key={`${edge.taskId}-${index}`}>
              <span>{edge.fromTable} → {edge.toTable}</span>
              <span>{edge.taskName}</span>
              <span>{edge.workflowName}</span>
              <span>{edge.scheduleCron || '—'}</span>
            </div>
          ))}
          {!lineage.edges.length ? <div className="da-hint">没有找到下游 ETL 血缘。</div> : null}
        </div>
      ) : <div className="da-hint">输入物理表，查看 ETL 任务链与下游表。</div>}
    </Modal>
  );
}

function OpsModal({ data, loading, error, runningBenchmarks, onRefresh, onRunBenchmarks, onClose }) {
  const status = data?.status || 'LOADING';
  return (
    <Modal
      title="运维可观测 / SRE 基准"
      onClose={onClose}
      wide
      footer={(
        <>
          <a className="da-btn ghost" href={data?.prometheusPath || '/actuator/prometheus'} target="_blank" rel="noreferrer">
            <Icon name="external" size={11} /> Prometheus
          </a>
          <button className="da-btn ghost" onClick={onRefresh} disabled={loading}>
            <Icon name={loading ? 'refresh' : 'chart'} size={11} className={loading ? 'da-spin' : ''} /> 刷新
          </button>
          <button className="da-btn primary" onClick={onRunBenchmarks} disabled={runningBenchmarks}>
            <Icon name={runningBenchmarks ? 'refresh' : 'play'} size={11} className={runningBenchmarks ? 'da-spin' : ''} />
            运行全部 SRE 基准
          </button>
        </>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      {!data ? (
        <div className="da-tree-empty"><Icon name="refresh" size={14} className="da-spin" /> 正在读取云端运行指标…</div>
      ) : (
        <>
          <div className="da-ops-hero">
            <div>
              <span className={`da-status ${status === 'UP' ? 'ok' : 'warn'}`}>{status}</span>
              <div className="da-ops-title">DataAgent Cloud</div>
              <div className="da-muted">运行 {formatUptime(data.uptimeSeconds)} · 更新于 {formatTime(data.time)}</div>
            </div>
            <div className="da-ops-hero-right">
              <strong>{data.queriesToday}</strong>
              <span>今日查询</span>
            </div>
          </div>

          <div className="da-ops-grid">
            <div className="da-ops-card"><span>平均耗时</span><strong>{formatDuration(Math.round(data.averageDurationMs))}</strong><small>P95 {formatDuration(data.p95DurationMs)}</small></div>
            <div className="da-ops-card"><span>失败查询</span><strong>{data.failedQueries}</strong><small>总计 {data.totalQueries} 次</small></div>
            <div className="da-ops-card"><span>慢查询</span><strong>{data.slowQueries}</strong><small>阈值以上</small></div>
            <div className="da-ops-card"><span>JVM 堆</span><strong>{formatBytes(data.heapUsedBytes)}</strong><small>最大 {formatBytes(data.heapMaxBytes)} · {data.threadCount} 线程</small></div>
            <div className="da-ops-card"><span>数据源</span><strong>{data.datasourceCount}</strong><small>{data.pools?.length || 0} 个连接池</small></div>
            <div className="da-ops-card"><span>查询缓存</span><strong>{data.cache?.hits ?? 0}</strong><small>命中 · 未命中 {data.cache?.misses ?? 0} · TTL {data.cache?.ttlSeconds ?? 0}s</small></div>
            <div className="da-ops-card"><span>审计 24h</span><strong>{data.audit?.last24h ?? 0}</strong><small>失败 {data.audit?.failed24h ?? 0} · 拦截 {data.audit?.blocked24h ?? 0}</small></div>
            <div className="da-ops-card"><span>SRE 基准</span><strong>{data.benchmarks?.active ?? 0}/{data.benchmarks?.total ?? 0}</strong><small>失败 {data.benchmarks?.failedLastRun ?? 0} · 慢 {data.benchmarks?.slowLastRun ?? 0} · 下次 {data.nextScheduledBenchmark ? formatTime(data.nextScheduledBenchmark) : '待运行'}</small></div>
          </div>

          <div className="da-kb-section-label">连接池</div>
          {(data.pools || []).length ? (
            <div className="da-ops-table">
              {(data.pools || []).map((pool) => (
                <div className="da-ops-row" key={pool.datasourceId}>
                  <span>{pool.name}<small>{pool.dialect}</small></span>
                  <span>active {pool.active}</span>
                  <span>idle {pool.idle}</span>
                  <span>total {pool.total}</span>
                  <span className={pool.waiting > 0 ? 'da-ops-warn' : ''}>waiting {pool.waiting}</span>
                </div>
              ))}
            </div>
          ) : <div className="da-hint">暂无已创建的连接池。</div>}

          <div className="da-kb-section-label">语义同步调度</div>
          <div className="da-ops-sync">
            <div>
              <span className={`da-status ${data.lastSync?.status === 'FAILED' ? 'warn' : 'ok'}`}>
                {data.lastSync?.status || 'NO RUN'}
              </span>
              <div>{data.lastSync ? `${data.lastSync.triggerType} · ${formatTime(data.lastSync.startedAt)}` : '尚未执行同步'}</div>
              <div className="da-muted">
                间隔 {formatInterval(data.semanticSyncIntervalMs)}
                {data.nextScheduledSync ? ` · 预计 ${formatTime(data.nextScheduledSync)}` : ''}
              </div>
            </div>
            <div className="da-ops-sync-links">
              <span>+{data.lastSync?.createdLinks ?? 0}</span>
              <span>~{data.lastSync?.updatedLinks ?? 0}</span>
              <span>-{data.lastSync?.removedLinks ?? 0}</span>
            </div>
          </div>

          <div className="da-kb-section-label">最近失败查询</div>
          {(data.recentErrors || []).length ? (data.recentErrors || []).slice(0, 5).map((row) => (
            <div className="da-ops-error" key={row.queryId}>
              <div className="da-mono">{row.sqlText}</div>
              <div>{row.errorMessage || '未知错误'} · {formatDuration(row.durationMs)} · {formatTime(row.createdAt)}</div>
            </div>
          )) : <div className="da-hint">没有失败查询记录。</div>}
        </>
      )}
    </Modal>
  );
}

function RsiModal({ overview, detail, loading, running, error, onRefresh, onStart, onClose }) {
  const run = detail?.run;
  const generations = detail?.generations || [];
  const pareto = detail?.paretoFront || [];
  return (
    <Modal
      title="RSI / 十代 Harness 自我演进"
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="da-btn ghost" onClick={onRefresh} disabled={loading || running}>
            <Icon name={loading ? 'refresh' : 'chart'} size={11} className={loading ? 'da-spin' : ''} /> 刷新
          </button>
          <button className="da-btn primary" onClick={onStart} disabled={running}>
            <Icon name={running ? 'refresh' : 'sparkles'} size={11} className={running ? 'da-spin' : ''} />
            {running ? '演进中…' : '运行 10 代 RSI'}
          </button>
        </>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      {!overview ? (
        <div className="da-tree-empty"><Icon name="refresh" size={14} className={loading ? 'da-spin' : ''} /> 正在读取 RSI 实验…</div>
      ) : (
        <>
          <div className="da-ops-grid">
            <div className="da-ops-card"><span>实验数</span><strong>{overview.runs}</strong><small>候选 {overview.candidates}</small></div>
            <div className="da-ops-card"><span>最佳 quality</span><strong>{(overview.bestQuality ?? 0).toFixed(3)}</strong><small>replay objective</small></div>
            <div className="da-ops-card"><span>最佳 cost</span><strong>{(overview.bestCost ?? 0).toFixed(1)}</strong><small>quality/cost Pareto</small></div>
            <div className="da-ops-card"><span>当前代数</span><strong>{run ? run.generations : 0}</strong><small>{run ? run.status : '等待运行'}</small></div>
          </div>

          {detail && run ? (
            <>
              <div className="da-kb-section-label">最佳 genome · {detail.best?.name}</div>
              <div className="da-ops-sync">
                <div className="da-mono" style={{ fontSize: 12, overflowWrap: 'anywhere' }}>
                  {JSON.stringify(detail.best?.genome || {}, null, 2)}
                </div>
                <div className="da-ops-sync-links">
                  <span>Q {detail.best?.quality?.toFixed(2)}</span>
                  <span>C {detail.best?.cost?.toFixed(1)}</span>
                  <span>L {Math.round(detail.best?.latencyMs || 0)}ms</span>
                </div>
              </div>

              <div className="da-kb-section-label">世代轨迹</div>
              <div className="da-ops-table">
                {generations.slice(-6).map((generation) => (
                  <div className="da-ops-row" key={generation.generation}>
                    <span>g{generation.generation}<small>best {generation.bestScore.toFixed(3)}</small></span>
                    <span>{generation.population?.[0]?.name || ''}</span>
                    <span>Q {(generation.population?.[0]?.quality ?? 0).toFixed(2)}</span>
                    <span>C {(generation.population?.[0]?.cost ?? 0).toFixed(1)}</span>
                    <span>n {generation.population?.length || 0}</span>
                  </div>
                ))}
              </div>

              <div className="da-kb-section-label">Pareto front · {pareto.length}</div>
              {pareto.length ? pareto.slice(0, 6).map((candidate) => (
                <div className="da-ops-row" key={candidate.id}>
                  <span>{candidate.name}<small>g{candidate.generation}</small></span>
                  <span>Q {candidate.quality.toFixed(2)}</span>
                  <span>C {candidate.cost.toFixed(1)}</span>
                  <span>L {Math.round(candidate.latencyMs)}ms</span>
                  <span>{candidate.passRate.toFixed(2)}</span>
                </div>
              )) : <div className="da-hint">运行一次 RSI 后显示 Pareto 前沿。</div>}
            </>
          ) : (
            <div className="da-hint">点击“运行 10 代 RSI”，系统会基于 SRE benchmark replay 生成 discovery tree、Pareto front 和最佳 harness。</div>
          )}
        </>
      )}
    </Modal>
  );
}

const EVOLUTION_STATUS = {
  PENDING: '待审',
  ACCEPTED: '已采纳',
  PARTIAL: '部分采纳',
  REJECTED: '已拒绝',
  ROLLED_BACK: '已回滚',
};

const EVOLUTION_KIND = {
  CORRECTION_CERTIFY: '纠错认证',
  USAGE_PROMOTION: '反复使用晋升',
};

const EVOLUTION_VALIDATION = {
  NOT_VALIDATED: '待预检',
  PASSED: '预检通过',
  FAILED: '预检未通过',
};

const EVOLUTION_PAGE_SIZE = 20;

const EVOLUTION_FILTERS = [
  ['ALL', '全部'],
  ['PENDING', '待审'],
  ['ACCEPTED', '已采纳'],
  ['PARTIAL', '部分采纳'],
  ['REJECTED', '已拒绝'],
  ['ROLLED_BACK', '已回滚'],
];

const EVOLUTION_FIELDS = {
  status: '审核状态',
  notes: '备注 / 业务口径',
  sqlText: 'SQL',
  businessProblem: '业务问题',
};

const EVOLUTION_EVIDENCE = {
  source: '信号来源',
  feedbackId: '反馈 ID',
  sessionId: '会话 ID',
  rating: '用户评分',
  reviewer: '反馈人',
  correction: '纠正内容',
  observedUseCount: '触发时使用次数',
  useCount: '累计使用次数',
  threshold: '晋升阈值',
  lastValidationStatus: '上次验证状态',
  previousStatus: '原审核状态',
};

function evolutionText(value) {
  if (value === null || value === undefined || value === '') return '（空）';
  if (typeof value === 'string') return value;
  return JSON.stringify(value, null, 2);
}

function evolutionDuration(seconds) {
  if (seconds === null || seconds === undefined) return '暂无样本';
  if (seconds < 60) return `${seconds.toFixed(1)} 秒`;
  if (seconds < 3600) return `${(seconds / 60).toFixed(1)} 分钟`;
  if (seconds < 86400) return `${(seconds / 3600).toFixed(1)} 小时`;
  return `${(seconds / 86400).toFixed(1)} 天`;
}

function EvolutionModal({
  overview, metrics, proposals, selectedId, setSelectedId, loading, busy, error, view, pageInfo,
  onChangeView, onRefresh, onAction, onClose,
}) {
  const [selectedHunks, setSelectedHunks] = React.useState([]);
  const [note, setNote] = React.useState('');
  const [queryDraft, setQueryDraft] = React.useState(view.q || '');
  const [metricsOpen, setMetricsOpen] = React.useState(false);
  const selected = proposals.find((item) => item.id === selectedId) || null;
  const filter = view.status || 'ALL';
  const kind = view.kind || '';

  React.useEffect(() => {
    setSelectedHunks(selected?.hunks?.map((hunk) => hunk.id) || []);
  }, [selectedId, selected?.validationFreshness?.state, selected?.updatedAt]);

  React.useEffect(() => {
    setNote('');
  }, [selectedId, selected?.status]);

  React.useEffect(() => {
    setQueryDraft(view.q || '');
  }, [view.q]);

  function countFor(status) {
    const counts = {
      ALL: overview.total,
      PENDING: overview.pending,
      ACCEPTED: overview.accepted,
      PARTIAL: overview.partiallyAccepted,
      REJECTED: overview.rejected,
      ROLLED_BACK: overview.rolledBack,
    };
    return counts[status] ?? 0;
  }

  function chooseFilter(next) {
    if (next === filter) return;
    onChangeView({ status: next });
  }

  function submitSearch(event) {
    event.preventDefault();
    onChangeView({ q: queryDraft.trim() });
  }

  function toggleHunk(id) {
    setSelectedHunks((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]));
  }

  const visible = proposals;
  const isPending = selected?.status === 'PENDING';
  const isValidated = selected?.validationStatus === 'PASSED';
  const freshness = selected?.validationFreshness || null;
  const isFresh = Boolean(freshness?.current);
  const isApplied = Boolean(selected && ['ACCEPTED', 'PARTIAL'].includes(selected.status));
  const checkable = Boolean(isPending && isValidated && isFresh);
  const hunks = selected?.hunks || [];
  const validationAttempts = selected?.validationAttempts || [];
  const passedAttemptCount = validationAttempts.filter((attempt) => attempt.outcome === 'PASSED').length;
  const failedAttemptCount = validationAttempts.length - passedAttemptCount;
  const evidenceEntries = Object.entries(selected?.evidence || {}).filter(
    ([, value]) => value !== null && value !== undefined && value !== '',
  );
  const busyLabel = busy ? '处理中…' : '';
  const pendingDecision = Boolean(isPending || isApplied);
  const validationTone = !isPending ? '' : isValidated ? (isFresh ? 'ok' : 'stale') : selected?.validationStatus === 'FAILED' ? 'bad' : '';
  const showFreshness = Boolean(isPending && freshness);

  return (
    <Modal
      title="自进化治理 · 反馈驱动的受控演化"
      onClose={onClose}
      xwide
      footer={(
        <button className="da-btn ghost" onClick={onRefresh} disabled={loading || Boolean(busy)}>
          <Icon name="refresh" size={11} className={loading ? 'da-spin' : ''} /> 刷新提案
        </button>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      {loading && !overview ? (
        <div className="da-tree-empty">
          <Icon name="refresh" size={14} className="da-spin" /> 正在读取自进化提案…
        </div>
      ) : !overview ? (
        <div className="da-hint">暂时无法读取自进化概览，请点击“刷新提案”重试。</div>
      ) : (
        <>
          <div className="da-evo-intro">
            反馈纠错与高复用查询只会生成提案，不会自动改写知识。先执行只读 SQL 预检，再由管理员逐补丁采纳；每次应用与回滚都保留修订记录。
          </div>
          <div className="da-evo-stats">
            <div className="da-evo-stat"><span>待人工审阅</span><strong>{overview.pending}</strong><small>共 {overview.total} 条提案</small></div>
            <div className="da-evo-stat"><span>已采纳</span><strong>{overview.accepted}</strong><small>部分采纳 {overview.partiallyAccepted}</small></div>
            <div className="da-evo-stat"><span>已驳回</span><strong>{overview.rejected}</strong><small>已回滚 {overview.rolledBack}</small></div>
            <div className="da-evo-stat"><span>预检仍有效</span><strong>{overview.validatedPassed}</strong><small>已失效 {overview.staleValidations} · 失败 {overview.validatedFailed}</small></div>
            <div className="da-evo-stat"><span>待预检</span><strong>{overview.awaitingValidation}</strong><small>只读 SQL 预检后才可采纳</small></div>
          </div>
          <div className="da-evo-kind-line">
            <span>纠错认证 <strong>{overview.byKind?.CORRECTION_CERTIFY || 0}</strong></span>
            <span>反复使用晋升 <strong>{overview.byKind?.USAGE_PROMOTION || 0}</strong></span>
            <span className="da-evo-kind-note">预检绑定目标完整快照；目标改动后旧预检立即失效，补丁基线不再匹配时只能恢复基线或驳回重提。</span>
          </div>
          <div className="da-evo-analytics">
            <button
              type="button"
              className="da-evo-analytics-toggle"
              aria-expanded={metricsOpen}
              onClick={() => setMetricsOpen((open) => !open)}
            >
              <Icon name="chart" size={11} /> {metricsOpen ? '收起治理指标' : '查看治理指标'}
              <span>采纳率 · 审阅时效 · 回滚率 · 近 14 天趋势</span>
            </button>
            {metricsOpen && metrics ? (
              <div className="da-evo-analytics-body">
                <div className="da-evo-kpis">
                  <div><span>审阅采纳率</span><strong>{(metrics.acceptanceRate * 100).toFixed(1)}%</strong><small>已决策 {metrics.accepted + metrics.partiallyAccepted + metrics.rejected} 条</small></div>
                  <div><span>平均审阅耗时</span><strong>{evolutionDuration(metrics.avgTimeToDecisionSeconds)}</strong><small>首次提交至人工决定</small></div>
                  <div><span>回滚率</span><strong>{(metrics.rollbackRate * 100).toFixed(1)}%</strong><small>累计回滚 {metrics.rolledBack} 条</small></div>
                  <div><span>待审超 24h</span><strong>{metrics.pendingOver24h}</strong><small>当前待审 {metrics.pending} 条</small></div>
                </div>
                <div className="da-evo-trend">
                  <div className="da-evo-trend-head">
                    <span>近 14 天治理动作（UTC）</span>
                    <span className="da-evo-trend-legend"><i className="created" />新建 <i className="approved" />批准 <i className="rejected" />驳回 <i className="rolled" />回滚</span>
                  </div>
                  <div className="da-evo-trend-bars" role="img" aria-label="近 14 天新建、批准、驳回与回滚数量">
                    {metrics.trend.map((day) => {
                      const peak = Math.max(1, ...metrics.trend.map((item) => Math.max(item.created, item.approved, item.rejected, item.rolledBack)));
                      const title = `${day.date}：新建 ${day.created} · 批准 ${day.approved} · 驳回 ${day.rejected} · 回滚 ${day.rolledBack}`;
                      return (
                        <div className="da-evo-trend-day" key={day.date} title={title} aria-label={title}>
                          <span className="created" style={{ height: `${(day.created / peak) * 100}%` }} />
                          <span className="approved" style={{ height: `${(day.approved / peak) * 100}%` }} />
                          <span className="rejected" style={{ height: `${(day.rejected / peak) * 100}%` }} />
                          <span className="rolled" style={{ height: `${(day.rolledBack / peak) * 100}%` }} />
                        </div>
                      );
                    })}
                  </div>
                  <div className="da-evo-trend-note">批准含后续被回滚的采纳动作，回滚单列；采纳率只统计最终采纳与驳回，不含待审。无动作日期保留空柱。</div>
                </div>
              </div>
            ) : null}
          </div>
          <div className="da-evo-filters">
            {EVOLUTION_FILTERS.map(([value, label]) => (
              <button
                key={value}
                className={`da-evo-filter ${filter === value ? 'active' : ''}`}
                onClick={() => chooseFilter(value)}
              >
                {label} <span>{countFor(value)}</span>
              </button>
            ))}
            <form className="da-evo-search" onSubmit={submitSearch}>
              <select
                className="da-select da-evo-select"
                aria-label="按信号类型筛选"
                value={kind}
                onChange={(event) => onChangeView({ kind: event.target.value })}
                disabled={Boolean(busy)}
              >
                <option value="">全部信号</option>
                <option value="CORRECTION_CERTIFY">纠错认证</option>
                <option value="USAGE_PROMOTION">反复使用晋升</option>
              </select>
              <input
                className="da-input da-evo-query"
                aria-label="搜索演进提案"
                value={queryDraft}
                onChange={(event) => setQueryDraft(event.target.value)}
                placeholder="搜索标题、目标、证据…"
                maxLength={120}
              />
              <button className="da-btn small ghost" type="submit" disabled={Boolean(busy)}>
                <Icon name="search" size={11} /> 搜索
              </button>
              {view.q || kind ? (
                <button
                  className="da-btn small ghost"
                  type="button"
                  disabled={Boolean(busy)}
                  onClick={() => { setQueryDraft(''); onChangeView({ kind: '', q: '' }); }}
                >
                  清除筛选
                </button>
              ) : null}
            </form>
          </div>
          <div className="da-evo-layout">
            <div className="da-evo-left">
            <div className={`da-evo-list ${loading ? 'is-loading' : ''}`}>
              {visible.length ? visible.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`da-evo-item ${item.id === selectedId ? 'active' : ''}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <span className="da-evo-item-top">
                    <span className={`da-evo-pill status-${item.status.toLowerCase()}`}>
                      {EVOLUTION_STATUS[item.status] || item.status}
                    </span>
                    <span className="da-evo-item-kind">{EVOLUTION_KIND[item.kind] || item.kind}</span>
                  </span>
                  <span className="da-evo-item-title">{item.title}</span>
                  <span className="da-evo-item-meta">
                    <span>{item.occurrences > 1 ? `×${item.occurrences} 次信号` : '单次信号'}</span>
                    <span>{formatTime(item.updatedAt)}</span>
                  </span>
                </button>
              )) : (
                <div className="da-hint">
                  {loading
                    ? '正在加载提案…'
                    : view.q || kind || filter !== 'ALL'
                      ? '当前筛选条件下暂无提案，可清除筛选或切换状态。'
                      : '暂无提案。用户纠错反馈，或草稿查询被反复选用达到阈值后，会在这里出现待审提案。'}
                </div>
              )}
            </div>
            {pageInfo && pageInfo.totalPages > 1 ? (
              <div className="da-evo-pager">
                <button
                  className="da-btn small ghost"
                  disabled={Boolean(busy) || loading || pageInfo.first}
                  onClick={() => onChangeView({ page: Math.max(0, pageInfo.page - 1) })}
                >
                  上一页
                </button>
                <span>第 {pageInfo.page + 1} / {pageInfo.totalPages} 页</span>
                <button
                  className="da-btn small ghost"
                  disabled={Boolean(busy) || loading || pageInfo.last}
                  onClick={() => onChangeView({ page: pageInfo.page + 1 })}
                >
                  下一页
                </button>
              </div>
            ) : null}
            </div>
            <div className="da-evo-detail">
              {!selected ? (
                <div className="da-tree-empty"><Icon name="info" size={14} /> 从左侧选择一条提案查看证据与字段补丁。</div>
              ) : (
                <>
                  <div className="da-evo-detail-head">
                    <div>
                      <div className="da-evo-detail-title">{selected.title}</div>
                      <div className="da-evo-detail-sub">
                        {EVOLUTION_KIND[selected.kind] || selected.kind} · 目标 {selected.targetType}
                        <code>{selected.targetId ? String(selected.targetId).slice(0, 8) : '—'}</code>
                        {selected.occurrences > 1 ? <span>累计 {selected.occurrences} 次信号</span> : null}
                      </div>
                    </div>
                    <span className={`da-evo-pill status-${selected.status.toLowerCase()}`}>
                      {EVOLUTION_STATUS[selected.status] || selected.status}
                    </span>
                  </div>
                  <div className="da-evo-rationale">{selected.rationale}</div>

                  <div className={`da-evo-validation ${validationTone}`}>
                    <div className="da-evo-validation-main">
                      <Icon name={validationTone === 'ok' ? 'check' : validationTone === 'warn' ? 'warning' : validationTone ? 'warning' : 'info'} size={14} />
                      <div>
                        <strong>
                          {showFreshness && freshness.state === 'STALE' ? '预检已失效 · 需重新预检'
                            : showFreshness && isFresh ? '只读预检有效'
                              : EVOLUTION_VALIDATION[selected.validationStatus] || selected.validationStatus}
                        </strong>
                        <span>
                          {showFreshness
                            ? isValidated
                              ? `${freshness.message}${selected.validationMessage ? `。上次结果：${selected.validationMessage}` : ''}`
                              : freshness.message || '尚未预检。预检只读取数据源，并校验当前 SQL 是否仍可执行。'
                            : selected.validationMessage || (isValidated
                              ? (isApplied ? '采纳前已完成只读预检；目标已由本次人工修订更新。' : '该提案已有历史预检记录。')
                              : '尚未预检。')}
                        </span>
                      </div>
                    </div>
                    {isPending ? (
                      <button
                        className={`da-btn small ${isFresh ? 'ghost' : 'primary'}`}
                        onClick={() => onAction(selected.id, 'validate')}
                        disabled={Boolean(busy)}
                      >
                        <Icon name="refresh" size={11} className={busy === 'validate' ? 'da-spin' : ''} />
                        {busy === 'validate' ? '预检中…' : isValidated ? '重新预检' : '只读预检'}
                      </button>
                    ) : null}
                  </div>

                  {validationAttempts.length ? (
                    <>
                      <div className="da-evo-ledger-head">
                        <div className="da-kb-section-label">预检记录 · {validationAttempts.length} 次</div>
                        <small>通过 {passedAttemptCount} · 未通过 {failedAttemptCount} · 最新在前</small>
                      </div>
                      <div className="da-evo-ledger" role="list" aria-label="只读预检历史">
                        {validationAttempts.slice().reverse().map((attempt) => {
                          const attemptPassed = attempt.outcome === 'PASSED';
                          const changedFields = attempt.changedFields || [];
                          return (
                            <div className={`da-evo-attempt ${attemptPassed ? 'passed' : 'failed'}`} key={attempt.id} role="listitem">
                              <span className="da-evo-attempt-badge">#{attempt.attemptNumber} · {attemptPassed ? '通过' : '未通过'}</span>
                              <div className="da-evo-attempt-body">
                                <div className="da-evo-attempt-message">{attempt.message || (attemptPassed ? '只读预检通过' : '只读预检未通过')}</div>
                                <small>
                                  {attempt.actor || 'system'} · {formatTime(attempt.createdAt)}
                                  {attempt.rowCount !== null && attempt.rowCount !== undefined ? ` · rows=${attempt.rowCount}` : ''}
                                  {attempt.elapsedMs !== null && attempt.elapsedMs !== undefined ? ` · elapsedMs=${attempt.elapsedMs}` : ''}
                                </small>
                                {changedFields.length ? (
                                  <div className="da-evo-attempt-drift">变更字段 <code>{changedFields.join('、')}</code></div>
                                ) : null}
                                {attempt.sqlText ? (
                                  <details className="da-evo-attempt-sql">
                                    <summary>本次执行 SQL</summary>
                                    <pre>{attempt.sqlText}</pre>
                                  </details>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  ) : null}

                  {evidenceEntries.length ? (
                    <>
                      <div className="da-kb-section-label">触发证据</div>
                      <div className="da-evo-evidence">
                        {evidenceEntries.map(([key, value]) => (
                          <div className="da-evo-evidence-row" key={key}>
                            <span>{EVOLUTION_EVIDENCE[key] || key}</span>
                            <code>
                              {key === 'source' && value === 'USER_FEEDBACK' ? '用户纠错反馈'
                                : key === 'source' && value === 'USAGE_REUSE' ? '查询被反复选用'
                                  : evolutionText(value)}
                            </code>
                          </div>
                        ))}
                      </div>
                    </>
                  ) : null}

                  <div className="da-kb-section-label">字段补丁 · {hunks.length}</div>
                  {hunks.map((hunk, index) => {
                    const checked = selectedHunks.includes(hunk.id);
                    return (
                      <div className={`da-evo-hunk ${checked && checkable ? 'selected' : ''}`} key={hunk.id}>
                        <div className="da-evo-hunk-head">
                          {checkable ? (
                            <label className="da-evo-hunk-check">
                              <input type="checkbox" checked={checked} onChange={() => toggleHunk(hunk.id)} />
                              采纳此补丁
                            </label>
                          ) : <span className="da-evo-hunk-index">补丁 {index + 1}</span>}
                          <span className="da-evo-field">
                            {EVOLUTION_FIELDS[hunk.field] || hunk.field} <code>{hunk.id}</code>
                          </span>
                        </div>
                        {hunk.reason ? <div className="da-evo-hunk-reason">{hunk.reason}</div> : null}
                        <div className="da-evo-diff">
                          <div className="da-evo-diff-side before">
                            <span className="da-evo-diff-label">变更前</span>
                            <pre>{evolutionText(hunk.before)}</pre>
                          </div>
                          <div className="da-evo-diff-side after">
                            <span className="da-evo-diff-label">变更后</span>
                            <pre>{evolutionText(hunk.after)}</pre>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {pendingDecision ? (
                    <div className="da-evo-decision">
                      <div className="da-evo-decision-head">
                        <div className="da-kb-section-label">人工决策</div>
                        <span>
                          {isPending
                            ? isFresh
                              ? '勾选要应用的补丁；未选中的字段保持原值。'
                              : isValidated
                                ? '目标在预检后已变化，旧预检失效；若补丁基线不再匹配则无法采纳，请恢复基线内容，或填写原因驳回后重新提交反馈。'
                                : '预检通过后才可采纳；仍可填写原因后驳回。'
                            : '回滚会校验字段是否仍等于采纳后的值；若之后被修改则拒绝覆盖。'}
                        </span>
                      </div>
                      <textarea
                        className="da-textarea da-evo-note"
                        value={note}
                        onChange={(event) => setNote(event.target.value)}
                        placeholder={isPending ? '审阅说明（驳回必填；采纳可选）' : '回滚说明（可选），例如：发现该纠正导致回答回归'}
                        maxLength={1000}
                        disabled={Boolean(busy)}
                      />
                      <div className="da-evo-actions">
                        {isPending && isValidated ? (
                          <button
                            className="da-btn small primary"
                            disabled={Boolean(busy) || !isFresh || selectedHunks.length === 0}
                            onClick={() => onAction(selected.id, 'accept', { hunkIds: selectedHunks, note: note.trim() })}
                          >
                            <Icon name="check" size={11} className={busy === 'accept' ? 'da-spin' : ''} />
                            {busy === 'accept' ? '应用中…' : !isFresh
                              ? '预检已失效，需重新预检'
                              : selectedHunks.length === hunks.length
                                ? '采纳并应用' : `采纳所选 ${selectedHunks.length}/${hunks.length}`}
                          </button>
                        ) : null}
                        {isPending ? (
                          <button
                            className="da-btn small danger"
                            disabled={Boolean(busy) || !note.trim()}
                            title={!note.trim() ? '驳回必须填写原因' : ''}
                            onClick={() => onAction(selected.id, 'reject', { note: note.trim() })}
                          >
                            <Icon name="close" size={11} /> {busy === 'reject' ? '驳回中…' : '驳回提案'}
                          </button>
                        ) : null}
                        {isApplied ? (
                          <button
                            className="da-btn small danger"
                            disabled={Boolean(busy)}
                            onClick={() => onAction(selected.id, 'rollback', { note: note.trim() })}
                          >
                            <Icon name="history" size={11} /> {busy === 'rollback' ? '回滚中…' : '回滚到采纳前'}
                          </button>
                        ) : null}
                        {busy ? <span className="da-evo-busy">{busyLabel}</span> : null}
                      </div>
                    </div>
                  ) : null}

                  {selected.decidedBy || selected.resolutionNote || selected.decidedAt ? (
                    <div className="da-evo-resolution">
                      <div><span>处理人</span><strong>{selected.decidedBy || '—'}</strong></div>
                      <div><span>处理时间</span><strong>{selected.decidedAt ? formatTime(selected.decidedAt) : '—'}</strong></div>
                      {selected.resolutionNote ? <p>{selected.resolutionNote}</p> : null}
                    </div>
                  ) : null}

                  <div className="da-kb-section-label">修订历史 · {selected.revisions?.length || 0}</div>
                  {(selected.revisions || []).length ? (
                    <div className="da-evo-revisions">
                      {selected.revisions.slice().reverse().map((revision) => (
                        <div className="da-evo-revision" key={revision.id}>
                          <span className={`da-evo-rev-action ${revision.action === 'ROLLBACK' ? 'rollback' : ''}`}>
                            {revision.action === 'ROLLBACK' ? '回滚' : revision.action === 'APPLY' ? '应用' : revision.action} #{revision.revisionNumber}
                          </span>
                          <div>
                            <div>{revision.summary}</div>
                            <small>{revision.actor} · {formatTime(revision.createdAt)}</small>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="da-hint">尚无修订。提案只有在管理员采纳后才会产生 APPLY 修订；回滚会追加 ROLLBACK 修订。</div>
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

function Modal({ title, children, footer, onClose, wide = false, xwide = false }) {
  React.useEffect(() => {
    function handleKey(event) {
      if (event.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [onClose]);

  return (
    <div className="da-overlay" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div className={`da-modal ${wide ? 'wide' : ''} ${xwide ? 'xwide' : ''}`} role="dialog" aria-modal="true" aria-label={title}>
        <div className="da-modal-head">
          <div className="da-modal-title">{title}</div>
          <button className="da-icon-btn" onClick={onClose} title="关闭"><Icon name="close" size={14} /></button>
        </div>
        <div className="da-modal-body">{children}</div>
        {footer ? <div className="da-modal-foot">{footer}</div> : null}
      </div>
    </div>
  );
}

function SettingsModal({ apiBase, token, theme, onTheme, onClose, onSave }) {
  const [draftBase, setDraftBase] = React.useState(apiBase);
  const [draftToken, setDraftToken] = React.useState(storageGet('dataagent.token', token));
  const [testState, setTestState] = React.useState(null);
  const [testing, setTesting] = React.useState(false);

  async function testConnection() {
    setTesting(true);
    setTestState(null);
    try {
      const client = createApi({ baseUrl: draftBase, token: draftToken });
      const health = await client.health();
      setTestState({ ok: true, message: `连接成功 · ${health.service} ${health.version}` });
    } catch (error) {
      setTestState({ ok: false, message: error.message });
    } finally {
      setTesting(false);
    }
  }

  function save() {
    storageSet('dataagent.apiBase', draftBase.trim());
    storageSet('dataagent.token', draftToken.trim());
    onSave(draftBase.trim(), draftToken.trim());
  }

  return (
    <Modal
      title="DataAgent 设置"
      onClose={onClose}
      footer={(
        <>
          <button className="da-btn ghost" onClick={onClose}>取消</button>
          <button className="da-btn ghost" onClick={testConnection} disabled={testing}>
            <Icon name={testing ? 'refresh' : 'terminal'} size={12} className={testing ? 'da-spin' : ''} /> 测试连接
          </button>
          <button className="da-btn primary" onClick={save}>保存</button>
        </>
      )}
    >
      {testState ? (
        <div className={testState.ok ? 'da-warn-box' : 'da-error-box'} style={testState.ok ? { color: 'var(--da-green)', background: 'var(--da-green-soft)', borderColor: 'color-mix(in srgb, var(--da-green) 35%, transparent)' } : undefined}>
          {testState.message}
        </div>
      ) : null}
      <div className="da-field">
        <label className="da-label">云端 API 地址</label>
        <input className="da-input" value={draftBase} onChange={(event) => setDraftBase(event.target.value)} placeholder={DEFAULT_API_BASE} />
        <div className="da-hint">DSH 面板与独立 Studio 共用该地址；默认指向本机 Spring Boot 服务。</div>
      </div>
      <div className="da-field">
        <label className="da-label">API Token</label>
        <input className="da-input" type="password" value={draftToken} onChange={(event) => setDraftToken(event.target.value)} placeholder={DEFAULT_TOKEN} />
        <div className="da-hint">对应云服务环境变量 DATAAGENT_API_TOKEN。生产环境请使用短期令牌，不要把长期密钥写进知识库。</div>
      </div>
      <div className="da-form-row">
        <div className="da-field">
          <label className="da-label">主题</label>
          <select className="da-select" value={theme} onChange={(event) => onTheme(event.target.value)}>
            <option value="dark">深色</option>
            <option value="light">浅色</option>
          </select>
        </div>
        <div className="da-field">
          <label className="da-label">执行模式</label>
          <input className="da-input" value="云端只读网关" readOnly />
        </div>
      </div>
      <div className="da-warn-box" style={{ marginTop: 4 }}>
        <strong>DSH 集成：</strong>安装 dsh-plugin 后，侧边栏会出现 DataAgent SQL 面板；MCP 工具通过同一云端 API 获取执行计划、运行基准对比、检索知识库。数据库密码只保存在云端加密存储中。
      </div>
    </Modal>
  );
}

function ConnectionModal({ api, onClose, onCreated }) {
  const [form, setForm] = React.useState({
    name: '',
    dialect: 'POSTGRESQL',
    jdbcUrl: '',
    username: '',
    password: '',
    maxRows: 500,
    queryTimeoutSeconds: 15,
    description: '',
  });
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    setError('');
    if (!form.name.trim() || !form.jdbcUrl.trim()) {
      setError('连接名称和 JDBC URL 必填。');
      return;
    }
    setSaving(true);
    try {
      const created = await api.createDatasource({
        ...form,
        maxRows: Number(form.maxRows) || 500,
        queryTimeoutSeconds: Number(form.queryTimeoutSeconds) || 15,
      });
      await onCreated(created);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="注册云端数据源"
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="da-btn ghost" onClick={onClose}>取消</button>
          <button className="da-btn primary" onClick={submit} disabled={saving}>
            <Icon name={saving ? 'refresh' : 'database'} size={12} className={saving ? 'da-spin' : ''} /> 注册连接
          </button>
        </>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      <div className="da-form-row">
        <div className="da-field">
          <label className="da-label">连接名称</label>
          <input className="da-input" value={form.name} onChange={(event) => update('name', event.target.value)} placeholder="例如：订单生产库（只读）" />
        </div>
        <div className="da-field">
          <label className="da-label">方言</label>
          <select className="da-select" value={form.dialect} onChange={(event) => update('dialect', event.target.value)}>
            <option value="POSTGRESQL">PostgreSQL / openGauss / DWS</option>
            <option value="MYSQL">MySQL / MariaDB</option>
            <option value="H2">H2（本地演示）</option>
          </select>
        </div>
      </div>
      <div className="da-field">
        <label className="da-label">JDBC URL</label>
        <input className="da-input da-mono" value={form.jdbcUrl} onChange={(event) => update('jdbcUrl', event.target.value)} placeholder="jdbc:postgresql://db-host:5432/orders" />
        <div className="da-hint">只允许 PostgreSQL / openGauss / MySQL / H2；H2 禁止 INIT、RUNSCRIPT。生产建议只读账号 + 白名单网络。</div>
      </div>
      <div className="da-form-row">
        <div className="da-field">
          <label className="da-label">用户名</label>
          <input className="da-input" value={form.username} onChange={(event) => update('username', event.target.value)} autoComplete="off" />
        </div>
        <div className="da-field">
          <label className="da-label">密码</label>
          <input className="da-input" type="password" value={form.password} onChange={(event) => update('password', event.target.value)} autoComplete="new-password" />
          <div className="da-hint">AES-GCM 加密后存入云端元数据库，端侧永远不保存。</div>
        </div>
      </div>
      <div className="da-form-row">
        <div className="da-field">
          <label className="da-label">默认最大返回行数</label>
          <input className="da-input" type="number" min="1" max="5000" value={form.maxRows} onChange={(event) => update('maxRows', event.target.value)} />
        </div>
        <div className="da-field">
          <label className="da-label">查询超时（秒）</label>
          <input className="da-input" type="number" min="1" max="60" value={form.queryTimeoutSeconds} onChange={(event) => update('queryTimeoutSeconds', event.target.value)} />
        </div>
      </div>
      <div className="da-field">
        <label className="da-label">说明</label>
        <input className="da-input" value={form.description} onChange={(event) => update('description', event.target.value)} placeholder="连接用途、负责人、只读范围" />
      </div>
    </Modal>
  );
}

function SolveModal({ target, onClose, onSubmit, onCopy }) {
  const [form, setForm] = React.useState(target);
  const [saving, setSaving] = React.useState(false);
  const [error, setError] = React.useState('');

  function update(key, value) {
    setForm((current) => ({ ...current, [key]: value }));
  }

  async function submit() {
    setError('');
    if (!form.title.trim()) {
      setError('标题必填。');
      return;
    }
    setSaving(true);
    try {
      await onSubmit(form);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title="沉淀到团队知识库"
      onClose={onClose}
      wide
      footer={(
        <>
          <button className="da-btn ghost" onClick={onClose}>取消</button>
          <button className="da-btn ghost" onClick={() => onCopy(target.item.sqlText)}><Icon name="copy" size={12} /> 复制原 SQL</button>
          <button className="da-btn primary" onClick={submit} disabled={saving}>
            <Icon name={saving ? 'refresh' : 'book'} size={12} className={saving ? 'da-spin' : ''} /> 保存知识
          </button>
        </>
      )}
    >
      {error ? <div className="da-error-box">{error}</div> : null}
      <div className="da-warn-box">
        记录“问题 → 原 SQL → 根因 → 优化 SQL → 验证结果”，后续团队可以直接检索复用。原执行 ID：<span className="da-mono">{target.item.id.slice(0, 8)}</span>
      </div>
      <div className="da-field">
        <label className="da-label">标题</label>
        <input className="da-input" value={form.title} onChange={(event) => update('title', event.target.value)} />
      </div>
      <div className="da-field">
        <label className="da-label">问题 / 现象</label>
        <textarea className="da-textarea" value={form.problem} onChange={(event) => update('problem', event.target.value)} />
      </div>
      <div className="da-field">
        <label className="da-label">根因</label>
        <textarea className="da-textarea" value={form.rootCause} onChange={(event) => update('rootCause', event.target.value)} placeholder="例如：WHERE 对索引列使用 YEAR()，导致无法范围扫描。" />
      </div>
      <div className="da-field">
        <label className="da-label">优化步骤 / 验证</label>
        <textarea className="da-textarea" value={form.optimizationSteps} onChange={(event) => update('optimizationSteps', event.target.value)} placeholder="改写方式、索引变更、EXPLAIN 对比、基准结果与风险。" />
      </div>
      <div className="da-field">
        <label className="da-label">优化后 SQL</label>
        <textarea className="da-textarea" value={form.optimizedSql} onChange={(event) => update('optimizedSql', event.target.value)} placeholder="可选。建议粘贴已验证的候选 SQL。" />
      </div>
      <div className="da-form-row">
        <div className="da-field">
          <label className="da-label">标签（逗号分隔）</label>
          <input className="da-input" value={form.tags} onChange={(event) => update('tags', event.target.value)} placeholder="慢查询,索引,聚合" />
        </div>
        <div className="da-field">
          <label className="da-label">优化后耗时（ms）</label>
          <input className="da-input" type="number" min="0" value={form.afterDurationMs} onChange={(event) => update('afterDurationMs', event.target.value)} placeholder="可选" />
        </div>
      </div>
      <div className="da-field">
        <label className="da-label">原 SQL（只读）</label>
        <textarea className="da-textarea" value={target.item.sqlText} readOnly style={{ minHeight: 100 }} />
      </div>
    </Modal>
  );
}
