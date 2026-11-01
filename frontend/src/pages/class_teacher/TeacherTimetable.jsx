import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  Clock,
  Printer,
  Search,
  ChevronDown,
  Loader2,
  BookOpen,
  MapPin,
  User,
  AlertCircle
} from 'lucide-react';
import apiClient from '../../api/client';

export default function TeacherTimetable() {
  const [slots, setSlots] = useState([]);
  const [classInfo, setClassInfo] = useState({
    name: 'BCA Semester 3 · Section A',
    short_name: 'BCA S3 - A',
    academic_year: '2026-27'
  });
  const [availableClasses, setAvailableClasses] = useState([]);
  const [selectedClassId, setSelectedClassId] = useState('');
  const [loading, setLoading] = useState(true);

  // Filters State
  const [selectedDay, setSelectedDay] = useState('Monday');
  const [searchQuery, setSearchQuery] = useState('');

  // Defined Period Timings
  const PERIODS = [
    { num: 1, label: 'P1', time: '09:00–09:50', rawStart: '09:00', rawEnd: '09:50' },
    { num: 2, label: 'P2', time: '09:50–10:40', rawStart: '09:50', rawEnd: '10:40' },
    { num: 3, label: 'P3', time: '10:50–11:40', rawStart: '10:50', rawEnd: '11:40' },
    { num: 4, label: 'P4', time: '11:40–12:30', rawStart: '11:40', rawEnd: '12:30' },
    { num: 5, label: 'P5', time: '13:15–14:05', rawStart: '13:15', rawEnd: '14:05' },
    { num: 6, label: 'P6', time: '14:05–14:55', rawStart: '14:05', rawEnd: '14:55' }
  ];

  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'];

  const DAY_CODE_MAP = {
    MON: 'Monday',
    TUE: 'Tuesday',
    WED: 'Wednesday',
    THU: 'Thursday',
    FRI: 'Friday',
    SAT: 'Saturday',
    Monday: 'MON',
    Tuesday: 'TUE',
    Wednesday: 'WED',
    Thursday: 'THU',
    Friday: 'FRI',
    Saturday: 'SAT'
  };

  // Set today's day by default (Monday to Friday)
  useEffect(() => {
    const dayIndex = new Date().getDay(); // 0 is Sun, 1 is Mon, 5 is Fri
    const dayNames = ['Monday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Monday'];
    setSelectedDay(dayNames[dayIndex] || 'Monday');
  }, []);

  // Fetch Class Timetable Slots from Backend API
  const loadTimetableData = async () => {
    try {
      setLoading(true);
      const [slotsRes, classRes] = await Promise.all([
        apiClient.get('/timetable/slots/', {
          params: selectedClassId ? { academic_class: selectedClassId } : {}
        }),
        apiClient.get('/timetable/slots/class-details/').catch(() => null)
      ]);

      const slotsData = Array.isArray(slotsRes.data)
        ? slotsRes.data
        : slotsRes.data?.results || [];
      setSlots(slotsData);

      if (classRes?.data?.current_class) {
        setClassInfo(classRes.data.current_class);
        setAvailableClasses(classRes.data.available_classes || []);
      }
    } catch (err) {
      console.error('Failed to load timetable:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadTimetableData();
  }, [selectedClassId]);

  // Handle Timetable Printing
  const handlePrint = () => {
    window.print();
  };

  // 1. Matrix Grid Mapping: [Day][PeriodNumber] -> Slot Data
  const gridMatrix = useMemo(() => {
    const matrix = {
      Monday: {},
      Tuesday: {},
      Wednesday: {},
      Thursday: {},
      Friday: {}
    };

    slots.forEach((s) => {
      const pDetail = s.period_detail || {};
      const dayCode = pDetail.day_of_week || s.day_of_week;
      const dayName = DAY_CODE_MAP[dayCode] || dayCode;
      const pNum = pDetail.period_number || s.period_number;

      if (matrix[dayName] && pNum) {
        matrix[dayName][pNum] = s;
      }
    });

    return matrix;
  }, [slots]);

  // 2. Filtered Detailed Periods for Selected Day
  const detailedPeriods = useMemo(() => {
    return PERIODS.map((p) => {
      const slot = gridMatrix[selectedDay]?.[p.num];
      return {
        periodNumber: p.num,
        periodLabel: p.label,
        time: p.time,
        subject: slot?.subject_name || slot?.teacher_assignment?.subject?.name || 'Class activity',
        subjectCode: slot?.subject_code || slot?.teacher_assignment?.subject?.code || '',
        faculty: slot?.teacher_name || 'Class Teacher',
        classroom: slot?.classroom_number || slot?.classroom?.room_number || 'B-203'
      };
    }).filter((item) => {
      if (!searchQuery.trim()) return true;
      const q = searchQuery.toLowerCase().trim();
      return (
        item.subject.toLowerCase().includes(q) ||
        item.faculty.toLowerCase().includes(q) ||
        item.classroom.toLowerCase().includes(q)
      );
    });
  }, [selectedDay, gridMatrix, searchQuery]);

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-[#085447] animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading complete class timetable...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans text-slate-800">
      {/* Print-Only Header (Visible only when printing) */}
      <div className="hidden print:block text-center pb-4 border-b border-slate-300">
        <h1 className="text-xl font-bold uppercase tracking-wider text-slate-900">CHMM College for Advanced Studies</h1>
        <h2 className="text-sm font-semibold text-slate-700 mt-1">Weekly Teaching Schedule · {classInfo.name}</h2>
        <p className="text-xs text-slate-500">Academic Year 2026–27 · Effective from 01 Oct 2026</p>
      </div>

      {/* Screen Top Header (Hidden in Print) */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 print:hidden">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Timetable</h1>
          <p className="text-xs text-slate-500 mt-1">
            {classInfo.name} · Effective 01 Oct 2026 · Weekly teaching schedule
          </p>
        </div>

        <button
          onClick={handlePrint}
          className="px-4 py-2 border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold transition shadow-xs flex items-center gap-2 self-start sm:self-auto cursor-pointer"
        >
          <Printer className="w-3.5 h-3.5 text-slate-500" />
          <span>Print timetable</span>
        </button>
      </div>

      {/* 1. Weekly Class Schedule (Top Matrix Table) */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-6 shadow-xs space-y-4 print:border-none print:shadow-none print:p-0">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 print:hidden">
          <div>
            <h2 className="text-sm font-bold text-slate-900">Weekly class schedule</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Monday–Friday · 09:00–14:55 · Break 10:40–10:50 · Lunch 12:30–13:15
            </p>
          </div>

          <div className="flex items-center gap-1.5 px-3 py-1 bg-emerald-50 text-emerald-800 border border-emerald-200/80 rounded-lg text-xs font-bold font-mono self-start sm:self-auto">
            <Calendar className="w-3.5 h-3.5 text-emerald-600" />
            <span>Week of 05 Oct</span>
          </div>
        </div>

        {/* Matrix Grid */}
        <div className="rounded-xl border border-slate-200 overflow-hidden text-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-[11px] font-bold text-slate-500">
                <tr>
                  <th className="py-3 px-4 w-28 font-bold text-slate-700">Day</th>
                  {PERIODS.map((p) => (
                    <th key={p.num} className="py-3 px-3 text-center border-l border-slate-100 font-bold whitespace-nowrap">
                      {p.label} · {p.time}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {DAYS.map((day) => (
                  <tr
                    key={day}
                    onClick={() => setSelectedDay(day)}
                    className={`transition cursor-pointer ${
                      selectedDay === day
                        ? 'bg-emerald-50/40 font-semibold'
                        : 'hover:bg-slate-50/60'
                    }`}
                  >
                    <td className="py-3.5 px-4 font-bold text-slate-800 whitespace-nowrap">
                      {day}
                    </td>

                    {PERIODS.map((p) => {
                      const slot = gridMatrix[day]?.[p.num];
                      const subName = slot?.subject_name || slot?.teacher_assignment?.subject?.name;

                      return (
                        <td
                          key={p.num}
                          className="py-3.5 px-3 text-center border-l border-slate-100 font-medium text-slate-700 whitespace-nowrap"
                        >
                          {subName ? (
                            <span className="hover:text-emerald-800 transition">
                              {subName}
                            </span>
                          ) : (
                            <span className="text-slate-400">Class activity</span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* 2. Filter Bar & Detailed Day Breakdown (Bottom Section) */}
      <div className="space-y-4 pt-1">
        {/* Controls Row */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2.5 flex-1">
            {/* Search Input */}
            <div className="relative flex-1 min-w-[200px] max-w-sm">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Search subject or faculty"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full pl-8 pr-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium outline-none focus:border-[#085447] shadow-xs"
              />
            </div>

            {/* Day Selector Dropdown */}
            <div className="relative">
              <select
                value={selectedDay}
                onChange={(e) => setSelectedDay(e.target.value)}
                className="appearance-none pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-[#085447]"
              >
                {DAYS.map((d) => (
                  <option key={d} value={d}>
                    {d}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>

            {/* Class Dropdown */}
            <div className="relative">
              <select
                value={selectedClassId}
                onChange={(e) => setSelectedClassId(e.target.value)}
                className="appearance-none pl-3 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-700 outline-none cursor-pointer shadow-xs focus:border-[#085447]"
              >
                <option value="">{classInfo.short_name || 'BCA S3 - A'}</option>
                {availableClasses.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          {/* Periods & Duration Summary */}
          <div className="text-xs font-medium text-slate-500 self-end sm:self-auto">
            {detailedPeriods.length} periods · 5 hours
          </div>
        </div>

        {/* Detailed Periods Table */}
        <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50/70 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                <tr>
                  <th className="py-3 px-4 w-28">Day</th>
                  <th className="py-3 px-4 w-20">Period</th>
                  <th className="py-3 px-4 w-32">Time</th>
                  <th className="py-3 px-4">Subject</th>
                  <th className="py-3 px-4">Faculty</th>
                  <th className="py-3 px-4 w-28">Classroom</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {detailedPeriods.length === 0 ? (
                  <tr>
                    <td colSpan="6" className="py-12 text-center text-slate-400 font-medium">
                      No periods found for {selectedDay} matching your search.
                    </td>
                  </tr>
                ) : (
                  detailedPeriods.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/60 transition">
                      <td className="py-3 px-4 text-slate-700 font-medium">{selectedDay}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">{row.periodLabel}</td>
                      <td className="py-3 px-4 font-mono text-slate-500 text-[11px]">{row.time}</td>
                      <td className="py-3 px-4 font-bold text-slate-900">{row.subject}</td>
                      <td className="py-3 px-4 text-slate-700 font-medium">{row.faculty}</td>
                      <td className="py-3 px-4 font-mono font-semibold text-slate-700">{row.classroom}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}