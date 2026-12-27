package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class SleepSessionRecord extends IntervalRecord { private SleepSessionRecord(){}  public List<Stage> getStages(){return null;}
 public static final class Stage { public Stage(Instant s, Instant e, int t){} public Instant getStartTime(){return null;} public Instant getEndTime(){return null;} public int getType(){return 0;} }
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e){}  public SleepSessionRecord build(){return null;} } }
