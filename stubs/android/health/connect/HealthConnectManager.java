package android.health.connect;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.os.OutcomeReceiver;
import java.util.concurrent.Executor;
public class HealthConnectManager {
 public <T> void aggregateGroupByPeriod(AggregateRecordsRequest<T> r, Period p, Executor e, OutcomeReceiver<List<AggregateRecordsGroupedByPeriodResponse<T>>, HealthConnectException> c){}
 public <T> void aggregateGroupByDuration(AggregateRecordsRequest<T> r, Duration p, Executor e, OutcomeReceiver<List<AggregateRecordsGroupedByDurationResponse<T>>, HealthConnectException> c){}
 public <T extends Record> void readRecords(ReadRecordsRequest<T> r, Executor e, OutcomeReceiver<ReadRecordsResponse<T>, HealthConnectException> c){}
 public void insertRecords(List<Record> r, Executor e, OutcomeReceiver<InsertRecordsResponse, HealthConnectException> c){}
 public void deleteRecords(List<RecordIdFilter> r, Executor e, OutcomeReceiver<Void, HealthConnectException> c){}
}
