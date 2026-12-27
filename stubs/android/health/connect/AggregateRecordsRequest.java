package android.health.connect;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.os.OutcomeReceiver;
import java.util.concurrent.Executor;
public final class AggregateRecordsRequest<T> { private AggregateRecordsRequest(){} public static final class Builder<T> { public Builder(TimeRangeFilter f){} public Builder<T> addAggregationType(AggregationType<T> t){return this;} public AggregateRecordsRequest<T> build(){return null;} } }
