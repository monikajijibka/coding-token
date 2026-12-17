/**
 * Client half of @local/dsh-coding-token: a compact Token usage section in the
 * Session panel, read from the `codingTokens` session projection.
 */
window.__ModuleLoader__.load({
  id: '@local/dsh-coding-token',
  factory(require) {
    const React = require('react');
    const h = React.createElement;

    const NS = 'codingTokens';

    const zh = {
      'section.title': 'Token 用量',
      'usage.total': '总 token',
      'usage.cacheHit': '缓存命中',
      'usage.input': '未缓存输入',
      'usage.cacheRead': '缓存读取',
      'usage.cacheWrite': '缓存写入',
      'usage.output': '输出',
      'usage.reasoning': '推理',
      'usage.calls': '模型响应',
      'usage.tools': '工具调用',
      'usage.errors': '失败',
      'usage.subcalls': '子调用',
      'usage.suberrors': '子调用失败',
      'usage.pruned': '已裁剪结果',
      'hint.title': '优化提示',
      'tools.title': '按工具',
      'empty.usage': '此模型未返回 token 计数',
    };
    const en = {
      'section.title': 'Token usage',
      'usage.total': 'Total tokens',
      'usage.cacheHit': 'Cache hit',
      'usage.input': 'Uncached input',
      'usage.cacheRead': 'Cache read',
      'usage.cacheWrite': 'Cache write',
      'usage.output': 'Output',
      'usage.reasoning': 'Reasoning',
      'usage.calls': 'Model responses',
      'usage.tools': 'Tool calls',
      'usage.errors': 'failed',
      'usage.subcalls': 'sub-calls',
      'usage.suberrors': 'sub-call errors',
      'usage.pruned': 'Pruned results',
      'hint.title': 'Optimization hints',
      'tools.title': 'By tool',
      'empty.usage': 'This model reported no token counts',
    };

    function compact(n) {
      if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
      if (n >= 1000000) return (n / 1000000).toFixed(n >= 10000000 ? 0 : 1) + 'M';
      if (n >= 1000) return (n / 1000).toFixed(n >= 100000 ? 0 : 1) + 'k';
      return String(n);
    }

    function pct(rate) {
      if (rate === null || rate === undefined || !Number.isFinite(rate)) return 'n/a';
      return Math.round(rate * 1000) / 10 + '%';
    }

    const rowStyle = {
      display: 'flex', justifyContent: 'space-between', gap: '12px',
      lineHeight: '1.5', minWidth: 0,
    };
    const labelStyle = {
      color: 'var(--dsw-alias-label-secondary, #666)',
      overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
    };
    const valueStyle = {
      color: 'var(--dsw-alias-label-primary, #222)',
      fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap',
    };

    function Row({ label, value }) {
      return h('div', { style: rowStyle },
        h('span', { style: labelStyle }, label),
        h('span', { style: valueStyle }, value));
    }

    function TokenSection(props) {
      const t = props.t;
      const view = props.useProjection('codingTokens');
      if (!view || (view.usageCalls === 0 && view.toolCalls === 0 && view.turns === 0)) return null;

      const rows = [];
      if (view.usageCalls > 0) {
        rows.push(h(Row, { key: 'total', label: t('usage.total'), value: compact(view.totalTokens) }));
        rows.push(h(Row, { key: 'hit', label: t('usage.cacheHit'), value: pct(view.cacheHitRate) }));
        rows.push(h(Row, { key: 'input', label: t('usage.input'), value: compact(view.inputTokens) }));
        rows.push(h(Row, { key: 'cread', label: t('usage.cacheRead'), value: compact(view.cacheReadTokens) }));
        if (view.cacheWriteTokens > 0) {
          rows.push(h(Row, { key: 'cwrite', label: t('usage.cacheWrite'), value: compact(view.cacheWriteTokens) }));
        }
        rows.push(h(Row, { key: 'output', label: t('usage.output'), value: compact(view.outputTokens) }));
        if (view.reasoningTokens > 0) {
          rows.push(h(Row, { key: 'reasoning', label: t('usage.reasoning'), value: compact(view.reasoningTokens) }));
        }
        rows.push(h(Row, { key: 'calls', label: t('usage.calls'), value: String(view.usageCalls) }));
      } else {
        rows.push(h('div', { key: 'no-usage', style: { color: 'var(--dsw-alias-label-tertiary, #888)' } }, t('empty.usage')));
      }

      const toolParts = [String(view.toolCalls)];
      if ((view.ptcCalls ?? 0) > 0) toolParts.push('+' + view.ptcCalls + ' ' + t('usage.subcalls'));
      if (view.toolErrors > 0) toolParts.push(t('usage.errors') + ' ' + view.toolErrors);
      if ((view.ptcErrors ?? 0) > 0) toolParts.push(t('usage.suberrors') + ' ' + view.ptcErrors);
      const toolValue = toolParts.join(' · ');
      rows.push(h(Row, { key: 'tools', label: t('usage.tools'), value: toolValue }));
      if (view.prunedResults > 0) {
        rows.push(h(Row, { key: 'pruned', label: t('usage.pruned'), value: String(view.prunedResults) }));
      }

      const children = [
        h('div', { key: 'rows', style: { display: 'flex', flexDirection: 'column', gap: '2px' } }, rows),
      ];

      if (Array.isArray(view.tools) && view.tools.length > 0) {
        children.push(h('div', { key: 'tools-title', style: { marginTop: '8px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #666)' } }, t('tools.title')));
        children.push(h('div', { key: 'tools-list', style: { display: 'flex', flexWrap: 'wrap', gap: '4px 10px', marginTop: '2px' } },
          view.tools.slice(0, 8).map(tool => h('span', { key: tool.name, style: { color: 'var(--dsw-alias-label-secondary, #666)', fontVariantNumeric: 'tabular-nums' } },
            tool.name + ' ×' + tool.calls + (tool.errors > 0 ? ' (' + tool.errors + ' err)' : '')))));
      }

      if (Array.isArray(view.hints) && view.hints.length > 0) {
        children.push(h('div', { key: 'hints-title', style: { marginTop: '8px', fontWeight: 600, color: 'var(--dsw-alias-label-secondary, #666)' } }, t('hint.title')));
        children.push(h('ul', { key: 'hints', style: { margin: '4px 0 0', paddingLeft: '18px', display: 'flex', flexDirection: 'column', gap: '4px' } },
          view.hints.map((hint, i) => h('li', { key: i, style: { color: 'var(--dsw-alias-label-secondary, #666)' } }, hint))));
      }

      return h('div', {
        style: {
          display: 'flex', flexDirection: 'column', gap: '4px',
          fontSize: 'var(--dsw-font-xs-13, 12px)',
          color: 'var(--dsw-alias-label-secondary, #666)',
        },
      }, children);
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        try {
          ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'coding-token: dictionaries');
          ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
            name: 'conversation.session.panel.section',
            id: 'coding-token',
            order: 60,
            label: () => ctx.locale.bind(NS)('section.title'),
            locale: NS,
          }, TokenSection));
        } catch (error) {
          // Declared degradation: a registration failure must not break the client
          // module loader, so it cannot be rethrown. Behavior: the Token usage
          // section is absent and the user UI shows NOTHING (still silent); the
          // error is visible only in the DevTools console via console.error.
          // This is a console-only, documented degradation, not a UI-visible error.
          console.error('[coding-token] client registration failed; Token usage section disabled:', error);
        }
      },
    };
  },
});
