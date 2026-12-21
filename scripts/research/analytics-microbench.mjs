#!/usr/bin/env node
/**
 * Reproducible, dependency-free B1.6 analytics microbenchmark.
 * Run: node scripts/research/analytics-microbench.mjs [output.json]
 *
 * The output records measurements from the current runner. Timings are
 * comparative observations, not performance guarantees or app-level results.
 */
import { writeFile } from 'node:fs/promises';
import { performance } from 'node:perf_hooks';
import os from 'node:os';

const ROWS = Number(process.env.B16_ROWS ?? 100_000);
const COLS = 6;
const SERIES_POINTS = 1_000;
const KMEANS_POINTS = 50_000;
const ITERATIONS = 20;
let seed = 0x6d2b79f5;
function random() {
  seed ^= seed << 13;
  seed ^= seed >>> 17;
  seed ^= seed << 5;
  return (seed >>> 0) / 0x1_0000_0000;
}
function timed(fn) {
  const start = performance.now();
  const value = fn();
  return { milliseconds: Number((performance.now() - start).toFixed(3)), value };
}
const rows = Array.from({ length: ROWS }, (_, i) => {
  const group = i % 5;
  const x = (i % 997) / 997 + group * 0.15;
  const y = x * 2.7 + group * 0.4 + (random() - 0.5) * 0.2;
  return [
    String(i),
    i % 29 === 0 ? '' : String(group),
    i % 37 === 0 ? ' ' : x.toFixed(6),
    y.toFixed(6),
    i % 101 === 0 ? '=A1+B1' : 'record-' + (i % 2500),
    i % 53 === 0 ? '' : '2026-12-' + String((i % 28) + 1).padStart(2, '0')
  ];
});
const numeric = rows.map(row => Number(row[3]));
const pairedRows = rows.filter(row => row[2].trim() !== '' && row[3].trim() !== '');
const result = {
  schemaVersion: 1,
  generatedAt: new Date().toISOString(),
  runtime: { node: process.version, platform: process.platform, arch: process.arch, cpu: os.cpus()[0]?.model ?? 'unknown' },
  dataset: { rows: ROWS, columns: COLS, seriesPoints: SERIES_POINTS, kmeansPoints: KMEANS_POINTS, kmeansIterations: ITERATIONS },
  benchmarks: {}
};

result.benchmarks.classification = timed(() => {
  const numberPattern = /^-?\d+(?:\.\d+)?$/;
  let numericCells = 0;
  for (const row of rows) for (const value of row) if (numberPattern.test(value)) numericCells++;
  return { numericCells };
});

result.benchmarks.statistics = timed(() => {
  const sorted = [...numeric].sort((a, b) => a - b);
  const sum = numeric.reduce((total, value) => total + value, 0);
  const mean = sum / numeric.length;
  const variance = numeric.reduce((total, value) => total + (value - mean) ** 2, 0) / numeric.length;
  const frequencies = new Map();
  for (const value of numeric) frequencies.set(value, (frequencies.get(value) ?? 0) + 1);
  const mode = [...frequencies].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null;
  const quantile = p => sorted[Math.min(sorted.length - 1, Math.floor((sorted.length - 1) * p))];
  return { count: numeric.length, min: sorted[0], max: sorted.at(-1), mean, median: quantile(0.5), mode, q1: quantile(0.25), q3: quantile(0.75), variance, standardDeviation: Math.sqrt(variance) };
});

result.benchmarks.correlation = timed(() => {
  const xs = pairedRows.map(row => Number(row[2]));
  const ys = pairedRows.map(row => Number(row[3]));
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let covariance = 0, varianceX = 0, varianceY = 0;
  for (let i = 0; i < xs.length; i++) {
    const dx = xs[i] - meanX, dy = ys[i] - meanY;
    covariance += dx * dy; varianceX += dx * dx; varianceY += dy * dy;
  }
  return { pairCount: xs.length, pearson: covariance / Math.sqrt(varianceX * varianceY) };
});

result.benchmarks.groupBySum = timed(() => {
  const groups = new Map();
  for (const row of rows) {
    const key = row[1];
    groups.set(key, (groups.get(key) ?? 0) + Number(row[3]));
  }
  return { groups: groups.size, totals: Object.fromEntries(groups) };
});

result.benchmarks.ols = timed(() => {
  const xs = pairedRows.map(row => Number(row[2])), ys = pairedRows.map(row => Number(row[3]));
  const meanX = xs.reduce((a, b) => a + b, 0) / xs.length;
  const meanY = ys.reduce((a, b) => a + b, 0) / ys.length;
  let numerator = 0, denominator = 0;
  for (let i = 0; i < xs.length; i++) { numerator += (xs[i] - meanX) * (ys[i] - meanY); denominator += (xs[i] - meanX) ** 2; }
  const slope = numerator / denominator, intercept = meanY - slope * meanX;
  let residual = 0, total = 0;
  for (let i = 0; i < xs.length; i++) { const error = ys[i] - (intercept + slope * xs[i]); residual += error * error; total += (ys[i] - meanY) ** 2; }
  return { pairCount: xs.length, slope, intercept, rSquared: 1 - residual / total, residualStandardDeviation: Math.sqrt(residual / xs.length) };
});

result.benchmarks.profile = timed(() => {
  return Array.from({ length: COLS }, (_, column) => {
    let missing = 0, whitespace = 0, formulaLike = 0, numericCount = 0, maxLength = 0;
    const distinct = new Set();
    for (const row of rows) {
      const value = row[column];
      if (value === '') missing++;
      if (value.trim() === '' && value !== '') whitespace++;
      if (/^[=+@]/.test(value)) formulaLike++;
      if (/^-?\d+(?:\.\d+)?$/.test(value)) numericCount++;
      maxLength = Math.max(maxLength, value.length);
      distinct.add(value);
    }
    return { column, missing, whitespace, formulaLike, numericCount, distinct: distinct.size, maxLength };
  });
});

result.benchmarks.aggregateSeries = timed(() => {
  const buckets = Array.from({ length: SERIES_POINTS }, () => ({ sum: 0, count: 0 }));
  for (let i = 0; i < numeric.length; i++) {
    const bucket = Math.min(SERIES_POINTS - 1, Math.floor(i * SERIES_POINTS / numeric.length));
    buckets[bucket].sum += numeric[i]; buckets[bucket].count++;
  }
  return buckets.map(bucket => bucket.count ? bucket.sum / bucket.count : null);
});

result.benchmarks.forecast = timed(() => {
  const sample = numeric.slice(-5000);
  const mean = sample.reduce((a, b) => a + b, 0) / sample.length;
  const trailing = sample.slice(-30).reduce((a, b) => a + b, 0) / Math.min(30, sample.length);
  let absolutePercentageError = 0, count = 0;
  const residuals = [];
  for (let i = 30; i < sample.length; i++) {
    const prediction = sample.slice(i - 30, i).reduce((a, b) => a + b, 0) / 30;
    const residual = sample[i] - prediction;
    residuals.push(residual);
    if (sample[i] !== 0) { absolutePercentageError += Math.abs(residual / sample[i]); count++; }
  }
  const sortedResiduals = [...residuals].sort((a, b) => a - b);
  const residualQuantile = p => sortedResiduals[Math.min(sortedResiduals.length - 1, Math.floor((sortedResiduals.length - 1) * p))] ?? 0;
  return {
    naive: sample.at(-1),
    trailingMean30: trailing,
    mean,
    mape: count ? absolutePercentageError / count : null,
    empiricalBacktestInterval95: [
      trailing + residualQuantile(0.025),
      trailing + residualQuantile(0.975)
    ],
    backtestResidualCount: residuals.length
  };
});

result.benchmarks.kmeans = timed(() => {
  const centers = [[0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]];
  const points = Array.from({ length: KMEANS_POINTS }, (_, i) => {
    const center = centers[i % centers.length];
    return [center[0] + (random() - 0.5) * 0.2, center[1] + (random() - 0.5) * 0.2];
  });
  let means = [[0.1, 0.1], [0.9, 0.1], [0.1, 0.9], [0.9, 0.9]];
  let counts = [];
  for (let iteration = 0; iteration < ITERATIONS; iteration++) {
    const sums = means.map(() => [0, 0]); counts = means.map(() => 0);
    for (const point of points) {
      let best = 0, distance = Infinity;
      for (let k = 0; k < means.length; k++) {
        const dx = point[0] - means[k][0], dy = point[1] - means[k][1], candidate = dx * dx + dy * dy;
        if (candidate < distance) { best = k; distance = candidate; }
      }
      sums[best][0] += point[0]; sums[best][1] += point[1]; counts[best]++;
    }
    means = means.map((_, k) => counts[k] ? [sums[k][0] / counts[k], sums[k][1] / counts[k]] : means[k]);
  }
  return { clusterSizes: counts, centers: means };
});

result.memory = process.memoryUsage();
const outputPath = process.argv[2];
const json = JSON.stringify(result, null, 2) + '\n';
if (outputPath) await writeFile(outputPath, json, 'utf8');
process.stdout.write(json);
