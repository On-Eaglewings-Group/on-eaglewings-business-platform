export interface NavItem {
  title: string;
  href: string;
  icon: string;
  disabled?: boolean;
  external?: boolean;
}

export interface User {
  id: string;
  name: string;
  email: string;
  avatar?: string;
  role: string;
}

export interface StatCard {
  title: string;
  value: string | number;
  subtitle?: string;
  change?: string;
  changeType?: "increase" | "decrease";
  icon: string;
}

export interface Client {
  id: string;
  name: string;
  email: string;
  company: string;
  status: "active" | "inactive" | "prospect";
  avatar?: string;
  lastContact?: string;
}

export interface Project {
  id: string;
  name: string;
  client: string;
  status: "active" | "planning" | "completed" | "on-hold";
  progress: number;
  deadline: string;
}

export interface FollowUp {
  id: string;
  title: string;
  contact: string;
  dueDate: string;
  status: "pending" | "completed" | "overdue";
  type: "call" | "email" | "meeting";
}

export interface ActivityItem {
  id: string;
  type: "client" | "project" | "deal" | "followup";
  title: string;
  description: string;
  timestamp: string;
  user: string;
}

export interface SampleDataNotice {
  visible: boolean;
  message: string;
}