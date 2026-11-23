import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { SadhanaManagementView } from '../src/views/SadhanaManagementView';
import { Sidebar } from '../src/components/Sidebar';
import { sections } from '../src/services/sadhanaManagementModel';

test('all seven Sadhana screens render without sample customer analytics', () => {
  for (const section of sections) {
    const html = renderToStaticMarkup(createElement(SadhanaManagementView, { section, openPractices: () => {} }));
    assert.match(html, /Sadhana Management/);
    assert.doesNotMatch(html, /John Doe|Jane Doe|INITIAL_/);
  }
});
test('sidebar exposes every management section and retains practice content', () => {
  const html = renderToStaticMarkup(createElement(Sidebar, { currentTab: 'sadhana-management-overview', onSelectTab: () => {} }));
  for (const label of ['Sadhana Management', 'Customer Progress', 'Practice Analytics', 'Streak Management', 'XP &amp; Levels', 'Configuration', 'Sadhana Practices']) assert.ok(html.includes(label));
});
test('configuration is explicitly unsaved, publish disabled and scripture excluded', () => {
  const html = renderToStaticMarkup(createElement(SadhanaManagementView, { section: 'configuration', openPractices: () => {} }));
  assert.match(html, /unsaved preview/);
  assert.match(html, /Scripture Reading remains outside/);
  assert.match(html, /disabled=""[^>]*>Publish unavailable/);
  assert.match(html, /Sample completion: 70%/);
});
test('achievement monitoring never substitutes demonstration definitions or zero unlocks', () => {
  const html = renderToStaticMarkup(createElement(SadhanaManagementView, { section: 'achievements', openPractices: () => {} }));
  assert.match(html, /no verified persistent unlock ledger/);
  assert.doesNotMatch(html, /0 unlocks/);
});
