package android.health.connect.datatypes;
import java.time.*;
import java.util.*;
import android.health.connect.datatypes.units.*;
public final class ExerciseSessionRecord extends IntervalRecord { private ExerciseSessionRecord(){}  public int getExerciseType(){return 0;} public CharSequence getTitle(){return null;}
 public static final class Builder { public Builder(Metadata m, Instant s, Instant e, int t){} public Builder setTitle(CharSequence t){return this;} public ExerciseSessionRecord build(){return null;} } }
