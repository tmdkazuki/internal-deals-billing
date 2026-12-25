import { describe, expect, it } from "vitest";
import { addMonths, calcProfit, dayOf, nextRenewal, paymentDate, settle } from "../src/shared/calc";
import { base32Decode, base32Encode, hashPassword, totpAt, verifyPassword, verifyTotp } from "../src/worker/crypto";

describe("精算", () => {
  const t = { base: 800000, lower: 140, upper: 180 };
  it("幅の中なら単価のまま", () => expect(settle(t, 160)).toBe(800000));
  it("上限超過は 単価÷上限（10円未満切捨て）で加算", () => expect(settle(t, 190)).toBe(800000 + 10 * 4440));
  it("下限割れは 単価÷下限 で控除", () => expect(settle(t, 130)).toBe(800000 - 10 * 5710));
  it("単価の指定があればそれを使う", () => expect(settle({ ...t, overRate: 5000 }, 182)).toBe(810000));
  it("稼働時間なしは単価のまま", () => expect(settle(t, null)).toBe(800000));
  const u = { ...t, underRate: 6000, overRate: 4000, unitMinutes: 30 };
  it("30分単位：139.5h は30分控除", () => expect(settle(u, 139.5)).toBe(800000 - 3000));
  it("30分単位：139.75h（15分不足）も30分控除", () => expect(settle(u, 139.75)).toBe(800000 - 3000));
  it("30分単位：139.25h（45分不足）は60分控除", () => expect(settle(u, 139.25)).toBe(800000 - 6000));
  it("30分単位：180.75h（45分超過）は30分超過", () => expect(settle(u, 180.75)).toBe(800000 + 2000));
  it("30分単位：180.25h（15分超過）は超過なし", () => expect(settle(u, 180.25)).toBe(800000));
  it("精算：固定なら幅を外れても単価のまま", () => expect(settle({ ...u, fixed: 1 }, 120)).toBe(800000));
});

describe("粗利・インセン", () => {
  it("案件側と要員側に半分ずつ計上し、率を掛ける", () => {
    const p = calcProfit({ sales: 800000, cost: 650000, supportFee: 10000, extraCost: 0, salesOwnerId: 1, resourceOwnerId: 2, salesRate: 0.1, resourceRate: 0.05 });
    expect(p.grossProfit).toBe(140000);
    expect(p.salesSideProfit).toBe(70000);
    expect(p.resourceSideProfit).toBe(70000);
    expect(p.salesIncentive).toBe(7000);
    expect(p.resourceIncentive).toBe(3500);
  });
  it("奇数の端数は案件側に寄せ、合計は全体の粗利と一致", () => {
    const p = calcProfit({ sales: 100001, cost: 0, supportFee: 0, extraCost: 0, salesOwnerId: 1, resourceOwnerId: 2, salesRate: 0, resourceRate: 0 });
    expect(p.salesSideProfit + p.resourceSideProfit).toBe(100001);
    expect(p.salesSideProfit).toBe(50001);
  });
  it("赤字ならインセンは 0", () => {
    const p = calcProfit({ sales: 500000, cost: 600000, supportFee: 0, extraCost: 0, salesOwnerId: 1, resourceOwnerId: 2, salesRate: 0.1, resourceRate: 0.1 });
    expect(p.salesIncentive).toBe(0);
    expect(p.grossProfit).toBe(-100000);
  });
  it("インセン担当を別の人にできる", () => {
    const p = calcProfit({ sales: 200000, cost: 0, supportFee: 0, extraCost: 0, salesOwnerId: 1, resourceOwnerId: 2, salesRate: 0.1, resourceRate: 0.1, salesIncentiveOwnerId: 3 });
    expect(p.byOwner[0]).toMatchObject({ ownerId: 1, incentiveOwnerId: 3, incentive: 10000 });
    expect(p.byOwner[1]).toMatchObject({ ownerId: 2, incentiveOwnerId: 2 });
  });
});

describe("日付", () => {
  it("月の加算", () => { expect(addMonths("2026-12", 1)).toBe("2027-01"); expect(addMonths("2026-01", -1)).toBe("2025-12"); });
  it("末日の丸め", () => { expect(dayOf("2027-02", 31)).toBe("2027-02-28"); expect(dayOf("2028-02", 30)).toBe("2028-02-29"); });
  it("支払いサイト（月末締め翌月末）", () => expect(paymentDate("2026-12", 1, 31)).toBe("2027-01-31"));
  it("次回更新日は早いほう", () => expect(nextRenewal("2027-03-31", "2027-02-28")).toBe("2027-02-28"));
});

describe("認証", () => {
  it("パスワードハッシュの検証", async () => {
    const h = await hashPassword("Passw0rdPassw0rd");
    expect(await verifyPassword("Passw0rdPassw0rd", h.hash, h.salt)).toBe(true);
    expect(await verifyPassword("wrong", h.hash, h.salt)).toBe(false);
  });
  it("RFC 6238 のテストベクタ（SHA-1）", async () => {
    const secret = base32Encode(new TextEncoder().encode("12345678901234567890"));
    expect(await totpAt(secret, Math.floor(59 / 30))).toBe("287082");
    expect(await totpAt(secret, Math.floor(1111111109 / 30))).toBe("081804");
  });
  it("TOTP は前後30秒を許容し、それ以外は拒否", async () => {
    const secret = base32Encode(crypto.getRandomValues(new Uint8Array(20)));
    const now = Date.now();
    const step = Math.floor(now / 30000);
    expect(await verifyTotp(secret, await totpAt(secret, step - 1), now)).toBe(step - 1);
    expect(await verifyTotp(secret, await totpAt(secret, step - 3), now)).toBeNull();
  });
  it("base32 の往復", () => {
    const b = crypto.getRandomValues(new Uint8Array(20));
    expect([...base32Decode(base32Encode(b))]).toEqual([...b]);
  });
});
