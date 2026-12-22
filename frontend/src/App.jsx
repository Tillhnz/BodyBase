import { useCallback, useEffect, useState } from "react";
import { Navigate, Route, Routes, useNavigate } from "react-router-dom";
import { api, logoutRequest, setUnauthorizedHandler } from "./api.js";
import Shell from "./components/Shell.jsx";
import { ErrorBoundary, FeedbackHost } from "./components/feedback.jsx";
import { loadMeta, resetMeta } from "./meta.js";
import Activities, { ActivityDetail } from "./pages/Activities.jsx";
import Heatmap from "./pages/Heatmap.jsx";
import Admin from "./pages/Admin.jsx";
import Home from "./pages/Home.jsx";
import Today from "./os/Today.jsx";
import OsHealth from "./os/Health.jsx";
import Training from "./os/Training.jsx";
import Nutrition from "./os/Nutrition.jsx";
import OsSources from "./os/Sources.jsx";
import Plan from "./os/Plan.jsx";
import Brain from "./os/Brain.jsx";
import Battery from "./os/Battery.jsx";
import Login from "./pages/Login.jsx";
import MetricDetail from "./pages/MetricDetail.jsx";
import Settings from "./pages/Settings.jsx";
import Sleep from "./pages/Sleep.jsx";
import Trends from "./pages/Trends.jsx";
import Analysis from "./pages/Analysis.jsx";
import SleepNight from "./pages/SleepNight.jsx";
import Strength from "./strength/Strength.jsx";
import Habits from "./habits/Habits.jsx";
import ApiDocs from "./pages/ApiDocs.jsx";
import StrengthLog from "./strength/StrengthLog.jsx";
import WorkoutDetail from "./strength/WorkoutDetail.jsx";
import RoutineEditor from "./strength/RoutineEditor.jsx";
import { ExerciseDetail, ExerciseLibrary } from "./strength/Exercises.jsx";

export default function App() {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const loadUser = useCallback(async () => {
    try {
      const me = await api.get("/me");
      await loadMeta().catch(() => {});
      setUser(me);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async () => {
    await logoutRequest();
    resetMeta();
    setUser(null);
    navigate("/login");
  }, [navigate]);

  useEffect(() => {
    setUnauthorizedHandler(() => { setUser(null); navigate("/login"); });
    loadUser();
  }, [loadUser, navigate]);

  if (loading) return <div className="center muted">Lade …</div>;

  if (!user) {
    return (
      <>
        <FeedbackHost />
        <Routes>
          <Route path="/login" element={<Login onLoggedIn={loadUser} />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </>
    );
  }

  return (
    <>
      <FeedbackHost />
      <Shell user={user} onLogout={logout}>
        <ErrorBoundary>
          <Routes>
            <Route path="/" element={<Today />} />
            <Route path="/overview" element={<Home user={user} />} />
            <Route path="/training" element={<Training />} />
            <Route path="/nutrition" element={<Nutrition />} />
            <Route path="/plan" element={<Plan />} />
            <Route path="/brain" element={<Brain />} />
            <Route path="/battery" element={<Battery />} />
            <Route path="/activities" element={<Activities />} />
            <Route path="/activities/:id" element={<ActivityDetail />} />
            <Route path="/heatmap" element={<Heatmap />} />
            <Route path="/strength" element={<Strength />} />
            <Route path="/habits" element={<Habits />} />
            <Route path="/api-docs" element={<ApiDocs />} />
            <Route path="/strength/log" element={<StrengthLog />} />
            <Route path="/strength/workout/:id" element={<WorkoutDetail />} />
            <Route path="/strength/routine/:id" element={<RoutineEditor />} />
            <Route path="/strength/exercises" element={<ExerciseLibrary />} />
            <Route path="/strength/exercise/:id" element={<ExerciseDetail />} />
            <Route path="/sleep" element={<Sleep />} />
            <Route path="/sleep/:day" element={<SleepNight />} />
            <Route path="/health" element={<OsHealth />} />
            <Route path="/metric/:key" element={<MetricDetail user={user} onUser={setUser} />} />
            <Route path="/trends" element={<Trends />} />
            <Route path="/analysis" element={<Analysis />} />
            <Route path="/sources" element={<OsSources user={user} />} />
            <Route path="/settings" element={<Settings user={user} onChange={setUser} />} />
            {user.is_admin && <Route path="/admin" element={<Admin user={user} />} />}
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </ErrorBoundary>
      </Shell>
    </>
  );
}
