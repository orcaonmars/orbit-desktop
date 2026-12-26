import { describe, expect, it } from 'vitest';
import { AddressGuard, Bucket, allowedReach, normalizeAddress, reachOf } from '../src/main/bridge/policy';

describe('normalizeAddress', () => {
  it('handles a missing address', () => {
    expect(normalizeAddress(undefined)).toBe('');
    expect(normalizeAddress('')).toBe('');
  });

  it('strips the IPv4-mapped prefix, zone ids and case', () => {
    expect(normalizeAddress('::FFFF:10.0.0.1')).toBe('10.0.0.1');
    expect(normalizeAddress('FE80::1%Ethernet 2')).toBe('fe80::1');
    expect(normalizeAddress('::ffff:not-an-ip')).toBe('::ffff:not-an-ip');
    expect(normalizeAddress('::ffff:0:1')).toBe('::ffff:0:1');
  });
});

describe('reachOf', () => {
  it.each([
    ['127.0.0.1', 'loopback'],
    ['127.255.255.254', 'loopback'],
    ['::1', 'loopback'],
    ['::ffff:127.0.0.1', 'loopback'],
    ['10.0.0.0', 'lan'],
    ['172.15.255.255', 'outside'],
    ['172.16.0.0', 'lan'],
    ['172.31.255.255', 'lan'],
    ['172.32.0.0', 'outside'],
    ['192.168.255.255', 'lan'],
    ['192.169.0.1', 'outside'],
    ['169.254.1.1', 'lan'],
    ['169.253.1.1', 'outside'],
    ['100.63.255.255', 'outside'],
    ['100.64.0.0', 'tailnet'],
    ['100.127.255.255', 'tailnet'],
    ['100.128.0.0', 'outside'],
    ['0.0.0.0', 'outside'],
    ['fc00::1', 'lan'],
    ['fdff::1', 'lan'],
    ['fe80::abcd', 'lan'],
    ['febf::1', 'lan'],
    ['fec0::1', 'outside'],
    ['fd7a:115c:a1e0:ab12::1', 'tailnet'],
    ['fd7a:115c:a1e1::1', 'lan'],
    ['::', 'outside'],
  ])('classifies %s as %s', (address, reach) => {
    expect(reachOf(address)).toBe(reach);
  });

  it('treats anything that is not an address as outside', () => {
    expect(reachOf(undefined)).toBe('outside');
    expect(reachOf('')).toBe('outside');
    expect(reachOf('localhost')).toBe('outside');
    expect(reachOf('192.168.1')).toBe('outside');
    expect(reachOf('192.168.1.256')).toBe('outside');
  });
});

describe('allowedReach', () => {
  it('never admits the open internet and admits the tailnet only when asked', () => {
    for (const tailnet of [false, true]) {
      expect(allowedReach('loopback', tailnet)).toBe(true);
      expect(allowedReach('lan', tailnet)).toBe(true);
      expect(allowedReach('outside', tailnet)).toBe(false);
    }
    expect(allowedReach('tailnet', false)).toBe(false);
    expect(allowedReach('tailnet', true)).toBe(true);
  });
});

describe('Bucket', () => {
  it('spends a burst, refills no further than the burst and charges a cost', () => {
    let time = 0;
    const bucket = new Bucket(3, 2, () => time);
    expect(bucket.take(3)).toBe(true);
    expect(bucket.take()).toBe(false);
    time = 250;
    expect(bucket.take()).toBe(false);
    time = 500;
    expect(bucket.take()).toBe(true);
    time = 60_000;
    expect(bucket.take(4)).toBe(false);
    expect(bucket.take(3)).toBe(true);
    expect(bucket.take(0)).toBe(true);
  });
});

describe('AddressGuard', () => {
  const limits = { connectionsBurst: 2, connectionsPerMinute: 60, failures: 3, failureWindowMs: 1000, blockMs: 5000 };

  it('limits new connections per address', () => {
    let time = 0;
    const guard = new AddressGuard(() => time, limits);
    expect(guard.admit('10.0.0.2')).toBe(true);
    expect(guard.admit('10.0.0.2')).toBe(true);
    expect(guard.admit('10.0.0.2')).toBe(false);
    expect(guard.admit('10.0.0.3')).toBe(true);
    time = 1000;
    expect(guard.admit('10.0.0.2')).toBe(true);
  });

  it('blocks an address after repeated failures and lets it back in later', () => {
    let time = 0;
    const guard = new AddressGuard(() => time, limits);
    guard.fail('10.0.0.4');
    guard.fail('10.0.0.4');
    expect(guard.blocked('10.0.0.4')).toBe(false);
    guard.fail('10.0.0.4');
    expect(guard.blocked('10.0.0.4')).toBe(true);
    expect(guard.admit('10.0.0.4')).toBe(false);
    expect(guard.blocked('10.0.0.5')).toBe(false);
    time = 4999;
    expect(guard.admit('10.0.0.4')).toBe(false);
    time = 5000;
    expect(guard.blocked('10.0.0.4')).toBe(false);
    expect(guard.admit('10.0.0.4')).toBe(true);
  });

  it('forgets failures that fall outside the window', () => {
    let time = 0;
    const guard = new AddressGuard(() => time, limits);
    guard.fail('10.0.0.6');
    guard.fail('10.0.0.6');
    time = 1000;
    guard.fail('10.0.0.6');
    expect(guard.blocked('10.0.0.6')).toBe(false);
    time = 1500;
    guard.fail('10.0.0.6');
    expect(guard.blocked('10.0.0.6')).toBe(false);
    time = 1900;
    guard.fail('10.0.0.6');
    expect(guard.blocked('10.0.0.6')).toBe(true);
  });
});
