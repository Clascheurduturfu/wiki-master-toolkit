(() => {
  const registry = window.__wmBridgeFeatures ||= {};
  const RARITIES = new Set(['C', 'PC', 'R', 'SR', 'UR', 'L']);
  const PRICE_PATH = /^\/api\/marketplace\/cards\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(price-history|sales)\/?$/i;

  registry.bridgePrices = {
    create(runtime) {
      const { originalFetch } = runtime.core;
      const observed = window.__wmAverageObservedPrices ||= new Map();

      function latestBucketAverage(buckets) {
        if (!Array.isArray(buckets) || !buckets.length) return null;
        let best = null;
        for (const bucket of buckets) {
          if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) throw new Error('Réponse invalide');
          if (bucket.count != null && Number(bucket.count) === 0) continue;
          const avg = bucket.avg;
          if (avg == null || avg === '') continue;
          if (typeof avg === 'boolean' || !Number.isFinite(Number(avg))) throw new Error('Réponse invalide');
          const numeric = Number(avg);
          if (numeric < 0) continue;
          const start = typeof bucket.start === 'string' ? bucket.start : '';
          if (!best || (start ? (!best.start || start >= best.start) : !best.start)) {
            best = { start, value: numeric };
          }
        }
        return best ? best.value : null;
      }

      function averagesFromHistory(byRarity) {
        const averages = {};
        for (const [rarity, entry] of Object.entries(byRarity)) {
          if (!RARITIES.has(rarity) || entry == null) continue;
          if (typeof entry !== 'object' || Array.isArray(entry)) throw new Error('Réponse invalide');
          const average = latestBucketAverage(entry.weekly) ?? latestBucketAverage(entry.monthly);
          if (average != null) averages[rarity] = average;
        }
        return averages;
      }

      function averagesFromLegacySummary(summary) {
        const averages = {};
        for (const [rarity, value] of Object.entries(summary)) {
          const average = value?.average;
          if (average == null || average === '') continue;
          if (!RARITIES.has(rarity)) continue;
          if (typeof average === 'boolean' || !Number.isFinite(Number(average))) throw new Error('Réponse invalide');
          averages[rarity] = Number(average);
        }
        return averages;
      }

      function averagesFromSummary(json) {
        if (json?.by_rarity && typeof json.by_rarity === 'object' && !Array.isArray(json.by_rarity)) {
          return averagesFromHistory(json.by_rarity);
        }
        if (json?.summary && typeof json.summary === 'object' && !Array.isArray(json.summary)) {
          return averagesFromLegacySummary(json.summary);
        }
        throw new Error('Réponse invalide');
      }

      function cardIdFromSummaryUrl(url) {
        try {
          const parsed = new URL(url, location.origin);
          if (parsed.origin !== location.origin) return null;
          const match = parsed.pathname.match(PRICE_PATH);
          if (!match) return null;
          if (match[2].toLowerCase() === 'sales' && parsed.searchParams.get('scope') !== 'summary') return null;
          return match[1];
        } catch { return null; }
      }
      function captureSummaryResponse(url, json) {
        const id = cardIdFromSummaryUrl(url);
        if (!id) return;
        try {
          const detail = { id, ok: true, averages: averagesFromSummary(json), title: json.wikipedia_title || null, fetchedAt: Date.now(), observed: true };
          observed.set(id, detail);
          window.dispatchEvent(new CustomEvent('wm-average-observed-price', { detail }));
        } catch { /* Malformed or unrelated site responses must not poison the cache. */ }
      }
      window.addEventListener('wm-average-request', async event => {
        const { id, requestId } = event.detail || {};
        if (!id || !requestId) return;
        let lastError;
        for (let attempt = 1; attempt <= 3; attempt++) {
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), 30000);
          try {
            const response = await originalFetch(`/api/marketplace/cards/${encodeURIComponent(id)}/price-history`, {
              method: 'GET', credentials: 'include', headers: { accept: '*/*' }, signal: controller.signal
            });
            if (!response.ok) {
              const error = new Error(`HTTP ${response.status}`);
              error.status = response.status;
              const body = await response.json().catch(() => ({}));
              error.automationLimit = body?.code === 'automation_limit';
              const retry = response.headers.get('Retry-After');
              const seconds = Number(retry);
              const rawDate = response.headers.get('Date');
              const serverNow = rawDate && !/^\d+(?:\.\d+)?$/.test(rawDate.trim()) ? Date.parse(rawDate) : NaN;
              if (Number.isFinite(serverNow)) error.serverNow = serverNow;
              error.retryAfterMs = retry ? Math.max(1000, Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retry) - Date.now()) : null;
              throw error;
            }
            const json = await response.json().catch(() => { throw new Error('Réponse invalide'); });
            const averages = averagesFromSummary(json);
            window.dispatchEvent(new CustomEvent('wm-average-response', {
              detail: { requestId, id, ok: true, title: json.wikipedia_title || null, averages }
            }));
            return;
          } catch (error) {
            lastError = error;
            const retryable = error.message !== 'Réponse invalide' && (!error.status || error.status >= 500);
            if (!retryable || attempt === 3) break;
          } finally { clearTimeout(timer); }
          await new Promise(resolve => setTimeout(resolve, 300 * attempt));
        }
        window.dispatchEvent(new CustomEvent('wm-average-response', {
          detail: {
            requestId, id, ok: false, status: lastError?.status || null,
            automationLimit: Boolean(lastError?.automationLimit),
            retryAfterMs: lastError?.retryAfterMs ?? 60000,
            hasRetryAfter: lastError?.retryAfterMs != null,
            serverNow: lastError?.serverNow || null,
            error: lastError?.name === 'AbortError' ? 'Délai dépassé' : String(lastError?.message || 'Erreur réseau')
          }
        }));
      });
      return { averagesFromSummary, cardIdFromSummaryUrl, captureSummaryResponse };
    }
  };
})();
