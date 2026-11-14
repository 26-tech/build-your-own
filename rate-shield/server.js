const express = require("express");
const cors = require("cors");
const app = express();

app.use(cors());

// ---- Cache ----
const cache = new Map();
const CACHE_TIME = 60 * 1000; // 60 seconds

function getCached(key) {
  const item = cache.get(key);
  if (!item) return null;

  if (Date.now() > item.expiresAt) {
    cache.delete(key);
    return null;
  }
  return item.data;
}

function setCached(key, data) {
  cache.set(key, { data, expiresAt: Date.now() + CACHE_TIME });
}

// ---- Fetch helpers ----
// AbortSignal.timeout stops waiting after 5 seconds
async function fetchCrypto() {
  const url =
    "https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,ethereum,solana&vs_currencies=usd";
  const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!response.ok) throw new Error("CoinGecko returned " + response.status);
  const raw = await response.json();
  return {
    BTC: raw.bitcoin.usd,
    ETH: raw.ethereum.usd,
    SOL: raw.solana.usd,
  };
}

async function fetchFiat(base) {
  const response = await fetch("https://open.er-api.com/v6/latest/" + base, {
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok) throw new Error("ER-API returned " + response.status);
  const raw = await response.json();
  return {
    EUR: raw.rates.EUR,
    GBP: raw.rates.GBP,
    INR: raw.rates.INR,
  };
}
async function getCoinbasePrices() {
  const pairs = { bitcoin: "BTC", ethereum: "ETH", solana: "SOL" };
  const out = {};
  await Promise.all(
    Object.entries(pairs).map(async ([name, symbol]) => {
      const r = await fetch(`https://api.coinbase.com/v2/prices/${symbol}-USD/spot`);
      if (!r.ok) throw new Error("Coinbase " + r.status);
      const json = await r.json();
      out[symbol] = Number(json.data.amount);
    })
  );
  return out;
}
function gapPercent(a,b){
  if(typeof a !=="number" || typeof b !=="number")return null;
  const gap = Math.abs(a-b);
  const average = (a+b)/2;
  return Number(((gap/average)*100).toFixed(3));
}
// ---- Route ----
app.get("/api/rates", async (req, res) => {
  const base = (req.query.base || "USD").toUpperCase();
  const key = "rates:" + base;

  const cached = getCached(key);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  // allSettled waits for both, even if one fails
  const [cryptoResult, fiatResult, coinbaseResult] = await Promise.allSettled([
  fetchCrypto(),
  fetchFiat(base),
  getCoinbasePrices(),
]);

  const warnings = [];
  let crypto = null;
  let fiat = null;
  let coinbase = null;
  if (cryptoResult.status === "fulfilled") {
    crypto = cryptoResult.value;
  } else {
    console.error("Crypto failed:", cryptoResult.reason.message);
    warnings.push("Crypto rates are unavailable right now");
  }

  if (fiatResult.status === "fulfilled") {
    fiat = fiatResult.value;
  } else {
    console.error("Fiat failed:", fiatResult.reason.message);
    warnings.push("Currency rates are unavailable right now");
  }
  
if (coinbaseResult.status === "fulfilled") {
  coinbase = coinbaseResult.value;
} else {
  console.error("Coinbase failed:", coinbaseResult.reason.message);
  warnings.push("Second crypto source unavailable");
}

  // Both failed: nothing useful to send
  if (!crypto && !fiat) {
    return res.status(502).json({ error: "All rate sources failed", warnings });
  }

  const result = {
    base,
    crypto,
    fiat,
    partial: warnings.length > 0,
    warnings,
    updatedAt: new Date().toISOString(),
  };

result.arbitrage = {
  bitcoin: gapPercent(crypto?.BTC, coinbase?.BTC),
  ethereum: gapPercent(crypto?.ETH, coinbase?.ETH),
  solana:gapPercent(crypto?.SOL, coinbase?.SOL),
};const diff = (a, b) => (a != null && b != null ? Math.abs(a - b) : null);

  // Only cache complete results, so a failure doesn't stick for 60 seconds
  if (warnings.length === 0) {
    setCached(key, result);
  }

  res.json({ ...result, cached: false });
});

app.listen(3000, () => console.log("Running on http://localhost:3000"));