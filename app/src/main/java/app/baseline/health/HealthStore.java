// SPDX-License-Identifier: GPL-3.0-only
package app.baseline.health;

import android.health.connect.AggregateRecordsGroupedByDurationResponse;
import android.health.connect.AggregateRecordsGroupedByPeriodResponse;
import android.health.connect.AggregateRecordsRequest;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.InsertRecordsResponse;
import android.health.connect.LocalTimeRangeFilter;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.RecordIdFilter;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.health.connect.datatypes.units.*;
import android.os.OutcomeReceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.Period;
import java.time.ZoneId;
import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.Executor;

/**
 * Talks to Health Connect and speaks JSON. Units out of here are always metric:
 * m, kg, L, kcal, mmHg, °C, mmol/L, %. The UI converts for display.
 */
final class HealthStore {
    interface Callback {
        void done(JSONObject result);
    }

    private static final int PAGE_SIZE = 2000;
    private static final int MAX_PAGE_SIZE = 5000;

    private final HealthConnectManager hc;
    private final Executor executor;
    private final String ownPackage;

    HealthStore(HealthConnectManager hc, Executor executor, String ownPackage) {
        this.hc = hc;
        this.executor = executor;
        this.ownPackage = ownPackage;
    }

    // ---- Totals and averages, computed (and de-duplicated across apps) by Health Connect ----

    /** Aggregation types for a metric: {value} or {avg, min, max}. */
    private static AggregationType<?>[] aggregations(String metric) {
        switch (metric) {
            case "steps": return new AggregationType<?>[] {StepsRecord.STEPS_COUNT_TOTAL};
            case "distance": return new AggregationType<?>[] {DistanceRecord.DISTANCE_TOTAL};
            case "energy": return new AggregationType<?>[] {ActiveCaloriesBurnedRecord.ACTIVE_CALORIES_TOTAL};
            case "floors": return new AggregationType<?>[] {FloorsClimbedRecord.FLOORS_CLIMBED_TOTAL};
            case "water": return new AggregationType<?>[] {HydrationRecord.VOLUME_TOTAL};
            case "heart": return new AggregationType<?>[] {
                    HeartRateRecord.BPM_AVG, HeartRateRecord.BPM_MIN, HeartRateRecord.BPM_MAX};
            default: throw new IllegalArgumentException("Not an aggregate metric: " + metric);
        }
    }

    private static double number(Object o) {
        if (o instanceof Number) return ((Number) o).doubleValue();
        if (o instanceof Length) return ((Length) o).getInMeters();
        if (o instanceof Energy) return ((Energy) o).getInCalories() / 1000.0;
        if (o instanceof Volume) return ((Volume) o).getInLiters();
        throw new IllegalArgumentException("Unexpected aggregate " + o.getClass());
    }

    @SuppressWarnings("unchecked")
    private static AggregationType<Object> cast(AggregationType<?> t) {
        return (AggregationType<Object>) t;
    }

    void daily(final String metric, String from, String to, final Callback cb) {
        final AggregationType<?>[] types = aggregations(metric);
        AggregateRecordsRequest.Builder<Object> b = new AggregateRecordsRequest.Builder<Object>(
                new LocalTimeRangeFilter.Builder()
                        .setStartTime(LocalDate.parse(from).atStartOfDay())
                        .setEndTime(LocalDate.parse(to).atStartOfDay())
                        .build());
        for (AggregationType<?> t : types) b.addAggregationType(cast(t));
        hc.aggregateGroupByPeriod(b.build(), Period.ofDays(1), executor,
                new Receiver<List<AggregateRecordsGroupedByPeriodResponse<Object>>>(cb) {
                    @Override JSONObject convert(List<AggregateRecordsGroupedByPeriodResponse<Object>> rows)
                            throws JSONException {
                        JSONArray points = new JSONArray();
                        for (AggregateRecordsGroupedByPeriodResponse<Object> row : rows) {
                            Object[] v = new Object[types.length];
                            for (int i = 0; i < v.length; i++) v[i] = row.get(cast(types[i]));
                            addPoint(points, row.getStartTime().toLocalDate().toString(), v);
                        }
                        return new JSONObject().put("points", points);
                    }
                });
    }

    void hourly(final String metric, String day, final Callback cb) {
        final AggregationType<?>[] types = aggregations(metric);
        final ZoneId zone = ZoneId.systemDefault();
        LocalDate d = LocalDate.parse(day);
        AggregateRecordsRequest.Builder<Object> b = new AggregateRecordsRequest.Builder<Object>(
                range(d.atStartOfDay(zone).toInstant(), d.plusDays(1).atStartOfDay(zone).toInstant()));
        for (AggregationType<?> t : types) b.addAggregationType(cast(t));
        hc.aggregateGroupByDuration(b.build(), Duration.ofHours(1), executor,
                new Receiver<List<AggregateRecordsGroupedByDurationResponse<Object>>>(cb) {
                    @Override JSONObject convert(List<AggregateRecordsGroupedByDurationResponse<Object>> rows)
                            throws JSONException {
                        JSONArray points = new JSONArray();
                        for (AggregateRecordsGroupedByDurationResponse<Object> row : rows) {
                            Object[] v = new Object[types.length];
                            for (int i = 0; i < v.length; i++) v[i] = row.get(cast(types[i]));
                            addPoint(points, row.getStartTime().atZone(zone).getHour(), v);
                        }
                        return new JSONObject().put("points", points);
                    }
                });
    }

    private static void addPoint(JSONArray points, Object key, Object[] v) throws JSONException {
        if (v[0] == null) return;
        JSONObject p = new JSONObject().put("k", key).put("v", number(v[0]));
        if (v.length == 3 && v[1] != null && v[2] != null) {
            p.put("lo", number(v[1])).put("hi", number(v[2]));
        }
        points.put(p);
    }

    // ---- Individual records ----

    private static Class<? extends Record> recordClass(String metric) {
        switch (metric) {
            case "resting": return RestingHeartRateRecord.class;
            case "hrv": return HeartRateVariabilityRmssdRecord.class;
            case "bp": return BloodPressureRecord.class;
            case "spo2": return OxygenSaturationRecord.class;
            case "resp": return RespiratoryRateRecord.class;
            case "vo2": return Vo2MaxRecord.class;
            case "weight": return WeightRecord.class;
            case "height": return HeightRecord.class;
            case "fat": return BodyFatRecord.class;
            case "temp": return BodyTemperatureRecord.class;
            case "glucose": return BloodGlucoseRecord.class;
            case "steps": return StepsRecord.class;
            case "distance": return DistanceRecord.class;
            case "energy": return ActiveCaloriesBurnedRecord.class;
            case "floors": return FloorsClimbedRecord.class;
            case "water": return HydrationRecord.class;
            case "sleep": return SleepSessionRecord.class;
            case "workout": return ExerciseSessionRecord.class;
            default: throw new IllegalArgumentException("Unknown metric: " + metric);
        }
    }

    void records(String metric, String from, String to, Callback cb) {
        ZoneId zone = ZoneId.systemDefault();
        TimeInstantRangeFilter range = range(
                LocalDate.parse(from).atStartOfDay(zone).toInstant(),
                LocalDate.parse(to).atStartOfDay(zone).toInstant());
        page(recordClass(metric), range, -1, new JSONArray(), cb);
    }

    private <T extends Record> void page(final Class<T> type, final TimeInstantRangeFilter range,
            long token, final JSONArray out, final Callback cb) {
        ReadRecordsRequestUsingFilters.Builder<T> b = new ReadRecordsRequestUsingFilters.Builder<T>(type)
                .setTimeRangeFilter(range)
                .setPageSize(PAGE_SIZE);
        if (token != -1) b.setPageToken(token);
        hc.readRecords(b.build(), executor, new Receiver<ReadRecordsResponse<T>>(cb) {
            @Override JSONObject convert(ReadRecordsResponse<T> page) throws JSONException {
                for (T r : page.getRecords()) out.put(toJson(r));
                long next = page.getNextPageToken();
                if (next != -1) {
                    page(type, range, next, out, cb);
                    return null;
                }
                return new JSONObject().put("records", out);
            }
        });
    }

    // ---- Raw totals per app ----
    // Health Connect's own totals skip any app that isn't in the user's priority list,
    // so an app can have written steps and still be missing from the total. This looks underneath.

    private static final class Source {
        long last;
        final Map<String, Double> sums = new TreeMap<>();
        private long countedUntil = Long.MIN_VALUE;
        private String countedKey;
        private double counted;

        /** Records arrive oldest first. Where one app's records overlap, only the larger counts. */
        void add(long start, long end, String key, double amount) {
            last = Math.max(last, end);
            if (start < countedUntil) {
                if (amount <= counted) return;
                sums.put(countedKey, sums.get(countedKey) - counted);
            }
            Double before = sums.get(key);
            sums.put(key, (before == null ? 0 : before) + amount);
            countedUntil = Math.max(countedUntil, end);
            countedKey = key;
            counted = amount;
        }
    }

    /** Sums raw records per app, keyed by local day, or by hour of day when hourly is true. */
    void sources(String metric, String from, String to, boolean hourly, Callback cb) {
        ZoneId zone = ZoneId.systemDefault();
        sourcePage(recordClass(metric), range(
                LocalDate.parse(from).atStartOfDay(zone).toInstant(),
                LocalDate.parse(to).atStartOfDay(zone).toInstant()),
                -1, hourly, zone, new TreeMap<String, Source>(), cb);
    }

    private <T extends Record> void sourcePage(final Class<T> type, final TimeInstantRangeFilter range,
            long token, final boolean hourly, final ZoneId zone, final Map<String, Source> out, final Callback cb) {
        ReadRecordsRequestUsingFilters.Builder<T> b = new ReadRecordsRequestUsingFilters.Builder<T>(type)
                .setTimeRangeFilter(range)
                .setPageSize(MAX_PAGE_SIZE);
        if (token != -1) b.setPageToken(token);
        hc.readRecords(b.build(), executor, new Receiver<ReadRecordsResponse<T>>(cb) {
            @Override JSONObject convert(ReadRecordsResponse<T> page) throws JSONException {
                for (T r : page.getRecords()) {
                    IntervalRecord x = (IntervalRecord) r;
                    String app = r.getMetadata().getDataOrigin().getPackageName();
                    Source s = out.get(app);
                    if (s == null) out.put(app, s = new Source());
                    String k = hourly ? String.valueOf(x.getStartTime().atZone(zone).getHour())
                            : x.getStartTime().atZone(zone).toLocalDate().toString();
                    s.add(x.getStartTime().toEpochMilli(), x.getEndTime().toEpochMilli(), k, amount(r));
                }
                long next = page.getNextPageToken();
                if (next != -1) {
                    sourcePage(type, range, next, hourly, zone, out, cb);
                    return null;
                }
                JSONArray list = new JSONArray();
                for (Map.Entry<String, Source> e : out.entrySet()) {
                    JSONObject sums = new JSONObject();
                    for (Map.Entry<String, Double> v : e.getValue().sums.entrySet()) sums.put(v.getKey(), v.getValue());
                    list.put(new JSONObject().put("src", e.getKey()).put("last", e.getValue().last).put("sums", sums));
                }
                return new JSONObject().put("sources", list);
            }
        });
    }

    private static double amount(Record r) {
        if (r instanceof StepsRecord) return ((StepsRecord) r).getCount();
        if (r instanceof DistanceRecord) return ((DistanceRecord) r).getDistance().getInMeters();
        if (r instanceof ActiveCaloriesBurnedRecord) return ((ActiveCaloriesBurnedRecord) r).getEnergy().getInCalories() / 1000.0;
        if (r instanceof FloorsClimbedRecord) return ((FloorsClimbedRecord) r).getFloors();
        throw new IllegalArgumentException("No amount for " + r.getClass());
    }

    private JSONObject toJson(Record r) throws JSONException {
        String source = r.getMetadata().getDataOrigin().getPackageName();
        JSONObject o = new JSONObject()
                .put("id", r.getMetadata().getId())
                .put("src", source)
                .put("own", ownPackage.equals(source));
        if (r instanceof InstantRecord) {
            o.put("t", ((InstantRecord) r).getTime().toEpochMilli());
        } else {
            o.put("t", ((IntervalRecord) r).getStartTime().toEpochMilli());
            o.put("e", ((IntervalRecord) r).getEndTime().toEpochMilli());
        }
        if (r instanceof RestingHeartRateRecord) o.put("v", ((RestingHeartRateRecord) r).getBeatsPerMinute());
        else if (r instanceof HeartRateVariabilityRmssdRecord) o.put("v", ((HeartRateVariabilityRmssdRecord) r).getHeartRateVariabilityMillis());
        else if (r instanceof OxygenSaturationRecord) o.put("v", ((OxygenSaturationRecord) r).getPercentage().getValue());
        else if (r instanceof RespiratoryRateRecord) o.put("v", ((RespiratoryRateRecord) r).getRate());
        else if (r instanceof Vo2MaxRecord) o.put("v", ((Vo2MaxRecord) r).getVo2MillilitersPerMinuteKilogram());
        else if (r instanceof WeightRecord) o.put("v", ((WeightRecord) r).getWeight().getInGrams() / 1000.0);
        else if (r instanceof HeightRecord) o.put("v", ((HeightRecord) r).getHeight().getInMeters());
        else if (r instanceof BodyFatRecord) o.put("v", ((BodyFatRecord) r).getPercentage().getValue());
        else if (r instanceof BodyTemperatureRecord) o.put("v", ((BodyTemperatureRecord) r).getTemperature().getInCelsius());
        else if (r instanceof BloodGlucoseRecord) o.put("v", ((BloodGlucoseRecord) r).getLevel().getInMillimolesPerLiter());
        else if (r instanceof HydrationRecord) o.put("v", ((HydrationRecord) r).getVolume().getInLiters());
        else if (r instanceof BloodPressureRecord) {
            o.put("v", ((BloodPressureRecord) r).getSystolic().getInMillimetersOfMercury());
            o.put("v2", ((BloodPressureRecord) r).getDiastolic().getInMillimetersOfMercury());
        } else if (r instanceof ExerciseSessionRecord) {
            ExerciseSessionRecord x = (ExerciseSessionRecord) r;
            o.put("type", x.getExerciseType());
            if (x.getTitle() != null) o.put("title", x.getTitle().toString());
        } else if (r instanceof SleepSessionRecord) {
            JSONArray stages = new JSONArray();
            for (SleepSessionRecord.Stage s : ((SleepSessionRecord) r).getStages()) {
                stages.put(new JSONArray().put(s.getType())
                        .put(s.getStartTime().toEpochMilli()).put(s.getEndTime().toEpochMilli()));
            }
            o.put("stages", stages);
        }
        return o;
    }

    // ---- Writing ----

    void insert(String metric, JSONObject in, Callback cb) throws JSONException {
        Metadata m = new Metadata.Builder()
                .setRecordingMethod(Metadata.RECORDING_METHOD_MANUAL_ENTRY).build();
        Instant t = Instant.ofEpochMilli(in.getLong("t"));
        Instant e = Instant.ofEpochMilli(in.optLong("e", in.getLong("t") + 1000));
        double v = in.optDouble("v", 0);
        Record r;
        switch (metric) {
            case "resting": r = new RestingHeartRateRecord.Builder(m, t, Math.round(v)).build(); break;
            case "spo2": r = new OxygenSaturationRecord.Builder(m, t, Percentage.fromValue(v)).build(); break;
            case "weight": r = new WeightRecord.Builder(m, t, Mass.fromGrams(v * 1000)).build(); break;
            case "height": r = new HeightRecord.Builder(m, t, Length.fromMeters(v)).build(); break;
            case "fat": r = new BodyFatRecord.Builder(m, t, Percentage.fromValue(v)).build(); break;
            case "temp": r = new BodyTemperatureRecord.Builder(m, t, 0, Temperature.fromCelsius(v)).build(); break;
            case "glucose": r = new BloodGlucoseRecord.Builder(m, t, 0,
                    BloodGlucose.fromMillimolesPerLiter(v), 0, 0).build(); break;
            case "bp": r = new BloodPressureRecord.Builder(m, t, 0,
                    Pressure.fromMillimetersOfMercury(v),
                    Pressure.fromMillimetersOfMercury(in.getDouble("v2")), 0).build(); break;
            case "water": r = new HydrationRecord.Builder(m, t, e, Volume.fromLiters(v)).build(); break;
            case "sleep": r = new SleepSessionRecord.Builder(m, t, e).build(); break;
            case "workout": r = new ExerciseSessionRecord.Builder(m, t, e, in.getInt("type")).build(); break;
            default: throw new IllegalArgumentException("Can't write " + metric);
        }
        hc.insertRecords(Collections.singletonList(r), executor, new Receiver<InsertRecordsResponse>(cb) {
            @Override JSONObject convert(InsertRecordsResponse x) throws JSONException {
                return new JSONObject().put("ok", true).put("id", x.getRecords().get(0).getMetadata().getId());
            }
        });
    }

    /** Health Connect only lets an app delete records that the same app wrote. */
    void delete(String metric, String id, Callback cb) {
        hc.deleteRecords(Collections.singletonList(RecordIdFilter.fromId(recordClass(metric), id)), executor,
                new Receiver<Void>(cb) {
                    @Override JSONObject convert(Void x) throws JSONException {
                        return new JSONObject().put("ok", true);
                    }
                });
    }

    private static TimeInstantRangeFilter range(Instant from, Instant to) {
        return new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build();
    }

    /** Every failure ends up as {"error": ...} in the UI instead of a crash. */
    static JSONObject error(Throwable e) {
        JSONObject o = new JSONObject();
        try {
            String msg = e.getMessage();
            o.put("error", msg == null || msg.isEmpty() ? e.getClass().getSimpleName() : msg);
            if (e instanceof HealthConnectException) o.put("code", ((HealthConnectException) e).getErrorCode());
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
        return o;
    }

    private abstract static class Receiver<R> implements OutcomeReceiver<R, HealthConnectException> {
        private final Callback cb;

        Receiver(Callback cb) {
            this.cb = cb;
        }

        /** Return null when another request will finish the job. */
        abstract JSONObject convert(R r) throws JSONException;

        @Override public void onResult(R r) {
            JSONObject out;
            try {
                out = convert(r);
            } catch (Exception | LinkageError e) {
                out = error(e);
            }
            if (out != null) cb.done(out);
        }

        @Override public void onError(HealthConnectException e) {
            cb.done(error(e));
        }
    }
}
