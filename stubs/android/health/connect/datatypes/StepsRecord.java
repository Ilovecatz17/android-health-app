package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class StepsRecord extends IntervalRecord { private StepsRecord(){} public static final AggregationType<Long> STEPS_COUNT_TOTAL=null; public long getCount(){return 0;}
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e, long c){}  public StepsRecord build(){return null;} } }
