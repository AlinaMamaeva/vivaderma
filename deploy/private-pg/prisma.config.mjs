import {defineConfig} from 'prisma/config'
export default defineConfig({
 schema:'backend/prisma/schema.prisma',
 migrations:{path:'backend/prisma/migrations'},
 datasource:{url:'postgresql://postgres@localhost/vd_staff?host=%2Fvar%2Frun%2Fpostgresql'}
})
