package android.health.connect;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.os.OutcomeReceiver;
import java.util.concurrent.Executor;
public final class ReadRecordsRequestUsingFilters<T extends Record> extends ReadRecordsRequest<T> { private ReadRecordsRequestUsingFilters(){} public static final class Builder<T extends Record> { public Builder(Class<T> c){} public Builder<T> setTimeRangeFilter(TimeRangeFilter f){return this;} public Builder<T> setPageSize(int n){return this;} public Builder<T> setPageToken(long n){return this;} public ReadRecordsRequestUsingFilters<T> build(){return null;} } }
