package android.health.connect;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.os.OutcomeReceiver;
import java.util.concurrent.Executor;
public final class TimeInstantRangeFilter implements TimeRangeFilter { private TimeInstantRangeFilter(){} public static final class Builder { public Builder(){} public Builder setStartTime(Instant t){return this;} public Builder setEndTime(Instant t){return this;} public TimeInstantRangeFilter build(){return null;} } }
