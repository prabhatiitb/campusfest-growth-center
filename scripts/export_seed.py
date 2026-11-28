import pandas as pd, json, warnings, numpy as np, sys
warnings.filterwarnings('ignore')
A=sys.argv[1]; out=sys.argv[2]
x=pd.read_excel(A,sheet_name=None)
m={'Event':'event','Targets':'targets','Campaigns':'campaigns','Daily Marketing':'daily_marketing','People':'people',
   'Interest and Engagement':'interactions','Registrations':'registrations','Registration History':'registration_history','Check-ins':'checkins'}
def conv(v,col):
    if v is None or (isinstance(v,float) and np.isnan(v)): return None
    if isinstance(v,pd.Timestamp):
        if col in ('activity_date','history_start','history_end'): return v.strftime('%Y-%m-%d')
        return v.strftime('%Y-%m-%dT%H:%M:%S+05:30')
    if isinstance(v,(np.integer,)): return int(v)
    if isinstance(v,(np.floating,)): return float(v)
    if isinstance(v,(np.bool_,)): return bool(v)
    return v
for s,t in m.items():
    df=x[s]
    rows=[{c:conv(v,c) for c,v in r.items()} for r in df.to_dict('records')]
    json.dump(rows,open(f'{out}/{t}.json','w'),ensure_ascii=False,separators=(',',':'))
    print(t,len(rows),list(df.columns)[:4])
# field guide + readme for the data dictionary
fg=x['Field guide']; json.dump(fg.to_dict('records'),open(f'{out}/field_guide.json','w'),ensure_ascii=False)
print('dtypes check', x['Daily Marketing'].dtypes.to_dict())
