import { loadHabitDetails } from "@/store/habits/habitDetails";
import { HabitsSettingsView } from "./components/HabitsSettingsView";
import { resetHabits, useHabits } from "@/store/habits/habits";
import { useNavigation } from "@/store/workspace/navigation";
export function HabitsSettings() {
  return (
    <HabitsSettingsView
      data={useHabits()}
      reset={resetHabits}
      loadDetails={loadHabitDetails}
      selectSection={(section) => useNavigation.getState().selectSettings(section)}
    />
  );
}
