import React from 'react';
import { Outlet } from 'react-router-dom';

export default function HodFaculty() {
  return (
    <div className="w-full">
      <Outlet />
    </div>
  );
}
