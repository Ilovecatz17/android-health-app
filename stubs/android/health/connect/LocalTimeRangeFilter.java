package android.health.connect;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
import android.health.connect.datatypes.*;
import android.health.connect.datatypes.Record;
import android.os.OutcomeReceiver;
import java.util.concurrent.Executor;
public final class LocalTimeRangeFilter implements TimeRangeFilter { private LocalTimeRangeFilter(){} public static final class Builder { public Builder(){} public Builder setStartTime(LocalDateTime t){return this;} public Builder setEndTime(LocalDateTime t){return this;} public LocalTimeRangeFilter build(){return null;} } }
