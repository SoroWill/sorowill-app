# #1058 Implement app forecast

## Built
- `src/lib/forecast.ts`: least-squares linear trend forecast (`forecastSeries`) with
  horizon-widening confidence intervals, plus `computeAccuracyMetrics` (MAE, RMSE, MAPE).

## Remaining
1. Wire the forecast into the app surface that consumes it (e.g. a dashboard/stats
   panel or an API route under `src/app/api/`), feeding it the relevant time series.
2. Add unit tests in `tests/unit/forecast.test.ts` covering:
   - exact linear series reproduces the trend with zero residual std dev,
   - intervals widen as `step` grows and contain the point estimate,
   - `computeAccuracyMetrics` on known actual/predicted pairs,
   - `RangeError` for < 2 observations and invalid confidence levels.
3. Add a docs entry (e.g. `docs/FORECAST.md`) describing the model and metrics.

## Done when
- Forecast is reachable from the app UI/API, tests pass, and docs describe the model.
