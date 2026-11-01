import React, { useState, useEffect, useRef } from 'react';
import {
  Camera,
  Mail,
  Phone,
  Building2,
  GraduationCap,
  MapPin,
  Save,
  Trash2,
  RefreshCw,
  Loader2,
  CheckCircle2,
  AlertCircle
} from 'lucide-react';
import apiClient from '../../api/client';

export default function TeacherProfile() {
  const [profile, setProfile] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [photoPreview, setPhotoPreview] = useState(null);
  const [statusMessage, setStatusMessage] = useState({ type: '', text: '' });

  const fileInputRef = useRef(null);

  // Live Form State
  const [fullName, setFullName] = useState('');
  const [designation, setDesignation] = useState('Assistant Professor');
  const [email, setEmail] = useState('');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [department, setDepartment] = useState('BCA');
  const [qualification, setQualification] = useState('');
  const [officeLocation, setOfficeLocation] = useState('Faculty Room - Computer Applications Block');

  const loadProfile = async () => {
    try {
      setLoading(true);
      const res = await apiClient.get('/faculty/teachers/me/');
      const d = res.data;
      setProfile(d);
      setFullName(d.full_name || `${d.first_name || ''} ${d.last_name || ''}`.trim());
      setDesignation(d.designation || 'Assistant Professor');
      setEmail(d.email || '');
      setPhoneNumber(d.phone_number || '');
      setDepartment(d.department_name || 'BCA');
      setQualification(d.qualification || 'B.ED');
      
      const existingPhoto = d.profile_picture || d.avatar || d.photo;
      if (existingPhoto) {
        setPhotoPreview(existingPhoto);
      } else {
        setPhotoPreview(null);
      }
    } catch (err) {
      console.error('Failed to load profile:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadProfile();
  }, []);

  // 1. ഫോട്ടോ മാറ്റാനും പുതിയത് അപ്‌ലോഡ് ചെയ്യാനും
  const handlePhotoSelect = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith('image/')) {
      setStatusMessage({ type: 'error', text: 'Please select a valid image file (JPG, PNG, WebP).' });
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setStatusMessage({ type: 'error', text: 'Image size too large. Maximum allowed size is 5MB.' });
      return;
    }

    // ലോക്കൽ പ്രിവ്യൂ ഉടനടി കാണിക്കുന്നു
    const localPreviewUrl = URL.createObjectURL(file);
    setPhotoPreview(localPreviewUrl);

    try {
      setUploadingPhoto(true);
      setStatusMessage({ type: '', text: '' });

      const formData = new FormData();
      formData.append('profile_picture', file);
      formData.append('avatar', file);

      // സർവറിലേക്ക് അപ്‌ലോഡ് ചെയ്യുന്നു (ഇത് വഴി HOD പാനലിലും ഈ ഫോട്ടോ ലഭിക്കും)
      const res = await apiClient.patch('/faculty/teachers/me/', formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      });

      if (res.data) {
        setProfile(res.data);
        const serverPhoto = res.data.profile_picture || res.data.avatar || res.data.photo;
        if (serverPhoto) setPhotoPreview(serverPhoto);
      }

      setStatusMessage({ type: 'success', text: 'Profile photo updated and synchronized across faculty portal!' });
      setTimeout(() => setStatusMessage({ type: '', text: '' }), 3500);
    } catch (err) {
      console.error('Failed to upload photo:', err);
      setStatusMessage({
        type: 'error',
        text: 'Failed to upload photo to server. Please try again.'
      });
    } finally {
      setUploadingPhoto(false);
      // ഇൻപുട്ട് റീസെറ്റ് ചെയ്യുന്നു
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  // 2. നിലവിലുള്ള ഫോട്ടോ പൂർണ്ണമായി ഡിലീറ്റ് ചെയ്യാൻ
  const handleDeletePhoto = async () => {
    if (!window.confirm('Are you sure you want to remove your profile photo? It will revert to your name initials.')) {
      return;
    }

    try {
      setUploadingPhoto(true);
      setStatusMessage({ type: '', text: '' });

      // ബാക്കെൻഡിൽ ഫോട്ടോ null ആക്കി മാറ്റുന്നു
      await apiClient.patch('/faculty/teachers/me/', {
        profile_picture: null,
        avatar: null
      });

      setPhotoPreview(null);
      setProfile((prev) => ({
        ...prev,
        profile_picture: null,
        avatar: null,
        photo: null
      }));

      setStatusMessage({ type: 'success', text: 'Profile photo removed successfully!' });
      setTimeout(() => setStatusMessage({ type: '', text: '' }), 3500);
    } catch (err) {
      // ബാക്കെൻഡ് JSON null സ്വീകരിച്ചില്ലെങ്കിൽ FormData വഴി ശൂന്യമാക്കി അയക്കുന്നു
      try {
        const formData = new FormData();
        formData.append('profile_picture', '');
        await apiClient.patch('/faculty/teachers/me/', formData);
        setPhotoPreview(null);
        setProfile((prev) => ({
          ...prev,
          profile_picture: null,
          avatar: null,
          photo: null
        }));
        setStatusMessage({ type: 'success', text: 'Profile photo removed successfully!' });
      } catch (e) {
        console.error('Failed to delete photo:', err);
        setStatusMessage({ type: 'error', text: 'Failed to delete photo. Please try again.' });
      }
    } finally {
      setUploadingPhoto(false);
    }
  };

  // 3. പ്രൊഫൈൽ വിവരങ്ങൾ സേവ് ചെയ്യുമ്പോൾ (HOD സൈഡിലും ഈ വിവരങ്ങൾ തന്നെയാണ് അപ്ഡേറ്റ് ആകുന്നത്)
  const handleSaveChanges = async () => {
    try {
      setSaving(true);
      setStatusMessage({ type: '', text: '' });

      const nameParts = fullName.trim().split(' ');
      const firstName = nameParts[0] || '';
      const lastName = nameParts.slice(1).join(' ') || '';

      const payload = {
        qualification,
        user: {
          first_name: firstName,
          last_name: lastName,
          phone_number: phoneNumber
        }
      };

      await apiClient.patch('/faculty/teachers/me/', payload);
      setStatusMessage({ type: 'success', text: 'Profile updated! All changes are now live for HOD & Admin.' });
      setTimeout(() => setStatusMessage({ type: '', text: '' }), 3000);
      loadProfile();
    } catch (err) {
      console.error('Failed to save profile:', err);
      setStatusMessage({ type: 'error', text: 'Failed to update profile. Please verify your details.' });
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="bg-white rounded-2xl border border-slate-200 p-20 flex flex-col items-center justify-center space-y-3">
        <Loader2 className="w-8 h-8 text-teal-800 animate-spin" />
        <span className="text-xs font-bold text-slate-500">Loading faculty profile & assignments...</span>
      </div>
    );
  }

  const currentPhoto = photoPreview || profile?.profile_picture || profile?.avatar || profile?.photo;

  return (
    <div className="space-y-6 max-w-7xl mx-auto pb-16 font-sans">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Profile</h1>
          <p className="text-xs text-slate-500 mt-1">
            Your identity, contact information and teaching assignments · Academic year 2026–27
          </p>
        </div>

        <button
          onClick={handleSaveChanges}
          disabled={saving || uploadingPhoto}
          className="px-4 py-2 bg-[#085447] hover:bg-[#064237] text-white rounded-xl text-xs font-bold transition shadow-sm flex items-center gap-2 self-start sm:self-auto cursor-pointer"
        >
          {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
          <span>Save changes</span>
        </button>
      </div>

      {statusMessage.text && (
        <div
          className={`p-3 rounded-xl text-xs font-bold flex items-center gap-2 ${
            statusMessage.type === 'error'
              ? 'bg-rose-50 text-rose-800 border border-rose-200'
              : 'bg-emerald-50 text-emerald-800 border border-emerald-200'
          }`}
        >
          {statusMessage.type === 'error' ? <AlertCircle className="w-4 h-4 shrink-0" /> : <CheckCircle2 className="w-4 h-4 shrink-0" />}
          <span>{statusMessage.text}</span>
        </div>
      )}

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Avatar & Actions */}
        <div className="lg:col-span-4 space-y-5">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 text-center shadow-sm space-y-4">
            {/* Avatar Circle */}
            <div className="relative w-28 h-28 mx-auto rounded-full bg-teal-50 border-2 border-teal-200 overflow-hidden flex items-center justify-center text-teal-900 text-3xl font-black shadow-inner">
              {currentPhoto ? (
                <img
                  src={currentPhoto}
                  alt={fullName}
                  className="w-full h-full object-cover"
                />
              ) : (
                <span>
                  {fullName ? fullName.split(' ').map((n) => n[0]).join('').substring(0, 2).toUpperCase() : 'DJ'}
                </span>
              )}

              {uploadingPhoto && (
                <div className="absolute inset-0 bg-black/60 flex items-center justify-center">
                  <Loader2 className="w-7 h-7 text-white animate-spin" />
                </div>
              )}
            </div>

            <div>
              <h2 className="text-base font-black text-slate-900">{fullName || 'Prof. Daniya Jijo'}</h2>
              <p className="text-xs text-slate-500 mt-0.5">{designation}</p>
              <div className="mt-2.5">
                <span className="inline-block px-3 py-1 rounded-full text-[10px] font-bold bg-teal-50 text-teal-800 border border-teal-200">
                  Class teacher - {department} S5
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-2 font-medium">
                CHMM College for Advanced Studies<br />Department of Computer Applications
              </p>
            </div>

            {/* Hidden File Input */}
            <input
              type="file"
              ref={fileInputRef}
              onChange={handlePhotoSelect}
              accept="image/png, image/jpeg, image/jpg, image/webp"
              className="hidden"
            />

            {/* Photo Action Buttons: Change/Edit & Delete */}
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                type="button"
                disabled={uploadingPhoto}
                onClick={() => fileInputRef.current?.click()}
                className="px-3.5 py-1.5 border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
              >
                {currentPhoto ? <RefreshCw className="w-3.5 h-3.5 text-slate-500" /> : <Camera className="w-3.5 h-3.5 text-slate-500" />}
                <span>{currentPhoto ? 'Edit photo' : 'Upload photo'}</span>
              </button>

              {currentPhoto && (
                <button
                  type="button"
                  disabled={uploadingPhoto}
                  onClick={handleDeletePhoto}
                  className="px-3.5 py-1.5 border border-rose-200 hover:bg-rose-50 text-rose-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50"
                  title="Remove profile photo"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              )}
            </div>
          </div>

          {/* Employment Details */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5 shadow-sm space-y-3">
            <h3 className="text-xs font-black text-slate-900 uppercase tracking-wider">Employment details</h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400 font-medium">Employee ID</span>
                <span className="font-mono font-bold text-slate-800">{profile?.employee_id || 'CHMM-FAC-042'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400 font-medium">Joined date</span>
                <span className="font-bold text-slate-800">{profile?.joining_date || '01 June 2021'}</span>
              </div>
              <div className="flex justify-between py-1 border-b border-slate-100">
                <span className="text-slate-400 font-medium">Account status</span>
                <span className="font-bold text-emerald-700 flex items-center gap-1">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" /> Active
                </span>
              </div>
              <div className="flex justify-between py-1">
                <span className="text-slate-400 font-medium">Primary role</span>
                <span className="font-bold text-slate-800">Faculty / Class Teacher</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Column: Personal Info & Assignments */}
        <div className="lg:col-span-8 space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div>
              <h2 className="text-sm font-black text-slate-900">Personal & contact information</h2>
              <p className="text-[11px] text-slate-400 mt-0.5">Keep your official records and contact details accurate</p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="font-bold text-slate-700 block mb-1">Full name</label>
                <input
                  type="text"
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Designation</label>
                <input
                  type="text"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">College email</label>
                <div className="relative">
                  <input
                    type="email"
                    value={email}
                    disabled
                    className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl outline-none text-slate-500 font-medium pr-8 cursor-not-allowed"
                  />
                  <Mail className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Mobile number</label>
                <div className="relative">
                  <input
                    type="text"
                    value={phoneNumber}
                    onChange={(e) => setPhoneNumber(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium pr-8"
                  />
                  <Phone className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Department</label>
                <input
                  type="text"
                  disabled
                  value={department}
                  className="w-full px-3 py-2 bg-slate-100 border border-slate-200 rounded-xl font-medium text-slate-600 cursor-not-allowed"
                />
              </div>

              <div>
                <label className="font-bold text-slate-700 block mb-1">Qualification</label>
                <input
                  type="text"
                  value={qualification}
                  onChange={(e) => setQualification(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium"
                />
              </div>

              <div className="sm:col-span-2">
                <label className="font-bold text-slate-700 block mb-1">Office location</label>
                <div className="relative">
                  <input
                    type="text"
                    value={officeLocation}
                    onChange={(e) => setOfficeLocation(e.target.value)}
                    className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-xl outline-none focus:border-teal-700 font-medium pr-8"
                  />
                  <MapPin className="w-3.5 h-3.5 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                </div>
              </div>
            </div>
          </div>

          {/* Assignments */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-sm space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black text-slate-900">Teaching assignment</h2>
                <p className="text-[11px] text-slate-400 mt-0.5">Assigned by Head of Department · Active semester</p>
              </div>
              <span className="text-xs font-bold text-teal-800 bg-teal-50 px-3 py-1 rounded-xl border border-teal-200 self-start sm:self-auto">
                BCA S5 3rd Year (2024–2027)
              </span>
            </div>

            <div className="border border-slate-200 rounded-xl overflow-hidden text-xs">
              <table className="w-full text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-[10px] font-bold text-slate-400 uppercase tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3">Subject</th>
                    <th className="py-2.5 px-3">Course code</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Target class</th>
                    <th className="py-2.5 px-3">Weekly periods</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {(profile?.assigned_subjects || []).length === 0 ? (
                    <tr>
                      <td colSpan="5" className="py-4 text-center text-slate-400 font-medium">
                        No active subject assignments found.
                      </td>
                    </tr>
                  ) : (
                    profile.assigned_subjects.map((sub, idx) => (
                      <tr key={idx} className="hover:bg-slate-50/50">
                        <td className="py-2.5 px-3 font-bold text-slate-800">{sub.name}</td>
                        <td className="py-2.5 px-3 font-mono text-teal-900 font-semibold">{sub.code}</td>
                        <td className="py-2.5 px-3">
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-slate-100 text-slate-600 border border-slate-200">
                            {sub.paper_type || 'Core'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-slate-600">{sub.class_name || 'BCA S5'}</td>
                        <td className="py-2.5 px-3 font-bold text-slate-700">{sub.periods || 4} periods</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}