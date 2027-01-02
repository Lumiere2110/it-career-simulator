import test from 'node:test';
import assert from 'node:assert/strict';

import {
  createContinuousNetworkWork,
  GENERATOR_DIFFICULTIES,
  GENERATOR_FAULT_TYPES,
  generateNetworkJob,
  NETWORK_WORK_CATEGORIES,
  verifyNetworkJob,
} from '../../src/network/generator.mjs';

test('Task 9: 全17種（継続15分野＋基礎2種）× 3難易度（51バリエーション）が解決可能・初期失敗・シード再現性を満たす', () => {
  assert.equal(GENERATOR_FAULT_TYPES.length, 17);
  assert.equal(NETWORK_WORK_CATEGORIES.length, 15);
  assert.equal(GENERATOR_DIFFICULTIES.length, 3);

  for (const difficulty of GENERATOR_DIFFICULTIES) {
    for (let i = 0; i < GENERATOR_FAULT_TYPES.length; i++) {
      const faultType = GENERATOR_FAULT_TYPES[i];
      const seed = 7000 + i * 31;
      const jobA = generateNetworkJob({ seed, faultType, difficulty });
      const jobB = generateNetworkJob({ seed, faultType, difficulty });

      // 1. シード再現性
      assert.deepEqual(jobA.initialTopology, jobB.initialTopology, `Seed reproducibility failed for ${faultType}/${difficulty}`);
      assert.equal(jobA.id, jobB.id);

      // 2. 初期状態失敗・正規解合格・別解合格・不正合格防止
      const v = jobA.verifySolvable();
      assert.equal(v.initialFailed, true, `${faultType}/${difficulty} must fail initially`);
      assert.equal(v.solvable, true, `${faultType}/${difficulty} must be solvable`);
      if (v.alternativePassed !== null) {
        assert.equal(v.alternativePassed, true, `${faultType}/${difficulty} alternative solution must pass`);
      }
      if (v.invalidRejected !== null) {
        assert.equal(v.invalidRejected, true, `${faultType}/${difficulty} invalid attempt must be rejected`);
      }
    }
  }
});

test('Task 7: 異なるシードで異なるバリエーション（IP/ポート/VLAN等）が生成され、難易度により複合障害数が変化する', () => {
  const s1 = generateNetworkJob({ seed: 101, faultType: 'acl_block', difficulty: 'beginner' });
  const s2 = generateNetworkJob({ seed: 202, faultType: 'acl_block', difficulty: 'beginner' });
  assert.notDeepEqual(s1.initialTopology, s2.initialTopology);

  const compBeg = generateNetworkJob({ seed: 303, faultType: 'compound_fault', difficulty: 'beginner' });
  const compAdv = generateNetworkJob({ seed: 303, faultType: 'compound_fault', difficulty: 'advanced' });
  assert.ok(compAdv.faultCount > compBeg.faultCount, 'advanced compound job should have more faults than beginner');
  assert.equal(compAdv.verifySolvable().solvable, true);
  assert.equal(compAdv.verifySolvable().invalidRejected, true);
});

test('Task 7: 生成業務セッションの初期状態・解決・保存復元・リセットが正しく動作する', () => {
  const job = generateNetworkJob({ seed: 4040, faultType: 'compound_fault', difficulty: 'advanced' });
  const session = job.createSession();

  assert.equal(session.evaluate().passed, false, 'initial session must fail');
  job.applySolution(session.sim);
  assert.equal(session.evaluate().passed, true, 'solved session must pass');

  // 保存
  const saved = session.serialize();

  // リセット → 初期障害状態へ戻る
  assert.equal(session.reset(), true);
  assert.equal(session.evaluate().passed, false, 'reset must return to initial failing state');

  // 保存データから復元 → 解決済状態へ戻る
  session.restore(saved);
  assert.equal(session.evaluate().passed, true, 'restore must recover solved state');
});

test('Task 7: 50シード連続ファズテストで全生成業務にIP衝突や解決不能が発生しない', () => {
  for (let seed = 1; seed <= 50; seed++) {
    const difficulty = GENERATOR_DIFFICULTIES[seed % 3];
    const job = generateNetworkJob({ seed: seed * 97, difficulty });
    const v = job.verifySolvable();
    assert.equal(v.initialFailed, true, `fuzz seed ${seed} (${job.faultType}/${difficulty}) must fail initially`);
    assert.equal(v.solvable, true, `fuzz seed ${seed} (${job.faultType}/${difficulty}) must be solvable`);
  }
});

test('Task 9: Claude Code互換の継続ネットワーク業務キュー(createContinuousNetworkWork)が15分野を一巡重複なく再現生成する', () => {
  const q1 = createContinuousNetworkWork({ seed: 'ne-pro-1', difficulty: 'standard' });
  const q2 = createContinuousNetworkWork({ seed: 'ne-pro-1', difficulty: 'standard' });
  const seen = new Set();
  for (let i = 0; i < 15; i++) {
    const a = q1.at(i);
    const b = q2.at(i);
    assert.equal(a.category, b.category);
    assert.equal(a.seed, b.seed);
    assert.deepEqual(a.job.initialTopology, b.job.initialTopology);
    assert.equal(verifyNetworkJob(a.job).solvable, true, `${a.category} must verify solvable`);
    seen.add(a.category);
  }
  assert.equal(seen.size, 15, 'All 15 continuous network categories must appear once in first round');
  // 2巡目の先頭が1巡目の末尾と連続しないこと
  assert.notEqual(q1.at(15).category, q1.at(14).category);
  assert.equal(q1.at(-1), null);
});
