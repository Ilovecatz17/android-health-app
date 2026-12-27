package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class ActiveCaloriesBurnedRecord extends IntervalRecord { private ActiveCaloriesBurnedRecord(){} public Energy getEnergy(){return null;} public static final AggregationType<Energy> ACTIVE_CALORIES_TOTAL=null; 
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e, Energy l){}  public ActiveCaloriesBurnedRecord build(){return null;} } }
